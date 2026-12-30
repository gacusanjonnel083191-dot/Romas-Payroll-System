import {orderEditEligibility} from './order-edit-policy.mjs'
import {isDuplicatePaymentReference, staffPaymentFailure} from './payment-errors.mjs'
import {isClosedFulfillmentDate, CHRISTMAS_CLOSURE_MESSAGE, isNewYearOrderCutoffReached, NEW_YEAR_ORDER_CUTOFF_MESSAGE} from './fulfillment-closure.mjs'
import {orderPaymentMethods} from './handoff-payments.mjs'
import {createClient} from 'npm:@supabase/supabase-js@2.105.4'
import {isNewOrderProductAvailable, BITES_PAUSE_MESSAGE} from './product-availability.mjs'
import {CHRISTMAS_PARTY_END, christmasPartyPrice, christmasPartyPriceChanged, isChristmasPartyItem} from './christmas-party-pricing.mjs'
import catalog from './catalog.json' with {type:'json'}
import {readLimitedBody} from './request-body.mjs'
import {consumeRateLimit, normalizePhoneForLimit} from './rate-limit.mjs'
import {createPreviewRouteCache, GUEST_QUOTE_IP_LIMIT, GUEST_QUOTE_SHARED_LIMIT, GUEST_QUOTE_WINDOW_SECONDS} from './delivery-quote-preview.mjs'
import {verifyTurnstileToken} from './turnstile.mjs'
import {canPerformStaffAction} from './staff-access.mjs'
import {handleEventPreorders} from './event-preorders.mjs'
import {nextManilaDayStart} from './queue-calendar.mjs'
import {retailInvoiceDayBounds} from './retail-invoice-calendar.mjs'
import {addressSuggestions, reverseAddress, roadRoute, validDeliveryPoint} from './delivery-routing.mjs'
import {
  cleanText, DELIVERY_COVERAGE, isOrderDateAllowed, isSundayPreorderTooLate, pricedItems, PICKUP_HOURS, validatePickupSchedule, validateSchedule, validAccessToken,
  validPhone, validRequestId,
} from './rules.mjs'

const CART_EDITS_ENABLED = Deno.env.get('PUBLIC_CUSTOMER_CART_EDITS_ENABLED') === 'true'
const SUBMISSIONS_ALLOWED_BY_SERVER = Deno.env.get('PUBLIC_ORDERING_SUBMISSIONS_ENABLED') === 'true'
const DELIVERY_ALLOWED_BY_SERVER = Deno.env.get('PUBLIC_ORDERING_DELIVERY_ENABLED') === 'true'
const ONLINE_DELIVERY_ORIGIN = 'Dagupan City - Malued (Centrum Gas)'
function onlinePickupTemporarilyPaused(locationName: string, now = Date.now()) {
  return locationName === 'Dagupan City - Malued (St. Albert School)' && now < Date.parse('2027-01-04T00:00:00+08:00')
}
const ROUTE_API_KEY = Deno.env.get('OPENROUTESERVICE_API_KEY') || ''
const ORDER_FIELDS = 'id,event_preorder_id,order_code,customer_name,customer_phone,phone_verified_at,phone_verified_by,phone_verification_method,fulfillment_type,pickup_location,pickup_address_snapshot,delivery_municipality,delivery_address,delivery_landmark,delivery_latitude,delivery_longitude,delivery_origin_location,delivery_quoted_at,scheduled_at,packaging,notes,status,payment_status,advance_payment_amount,advance_payment_version,paid_at,refunded_at,subtotal,delivery_fee,total,quote_basis,distance_km,created_at,updated_at'
const MAX_BODY_BYTES = 32_000
const TURNSTILE_SITE_KEY = Deno.env.get('PUBLIC_ORDERING_TURNSTILE_SITE_KEY') || ''
const TURNSTILE_SECRET_KEY = Deno.env.get('PUBLIC_ORDERING_TURNSTILE_SECRET_KEY') || ''

type Client = ReturnType<typeof createClient<any>>
type Body = Record<string, unknown>

function headers(origin: string | null) {
  const allowed = (Deno.env.get('PUBLIC_ORDERING_ALLOWED_ORIGINS') || '')
    .split(',').map(value => value.trim()).filter(Boolean)
  return {
    'Access-Control-Allow-Origin': origin && allowed.includes(origin) ? origin : '',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-retry-count',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Cache-Control': 'no-store',
    Vary: 'Origin',
  }
}

function response(origin: string | null, status: number, body: Body) {
  return new Response(JSON.stringify(body), {
    status, headers: {...headers(origin), 'Content-Type': 'application/json'},
  })
}

async function sha256(value: string) {
  const bytes = new TextEncoder().encode(value.toLowerCase())
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('')
}

async function staffIdentity(admin: Client, request: Request) {
  const authorization = request.headers.get('authorization') || ''
  const token = authorization.startsWith('Bearer ') ? authorization.slice(7) : ''
  if (!token) return null
  const {data: userResult, error: userError} = await admin.auth.getUser(token)
  if (userError || !userResult.user) return null
  const {data: staff, error} = await admin.from('admin_users')
    .select('id,full_name,role,extra_roles').eq('auth_user_id', userResult.user.id).eq('is_active', true).maybeSingle()
  if (error || !staff) return null
  const {data: permission, error: permissionError} = await admin.from('customer_order_staff_permissions')
    .select('access_level').eq('admin_user_id', staff.id).maybeSingle()
  if (permissionError) return null
  const roles = [staff.role,...String(staff.extra_roles || '').split(',')].map(value=>value.trim().toLowerCase())
  return {...staff, accessLevel:permission?.access_level || 'view', isOwner:roles.includes('owner')}
}

async function orderingControl(admin: Client) {
  const {data, error} = await admin.from('customer_ordering_control')
    .select('enabled,version,changed_at').eq('id', true).single()
  if (error || !data) return null
  const version = Number(data.version)
  if (!Number.isSafeInteger(version) || version < 0) return null
  return {enabled:data.enabled === true && SUBMISSIONS_ALLOWED_BY_SERVER,
    configuredEnabled:data.enabled === true, version,
    canOpen:SUBMISSIONS_ALLOWED_BY_SERVER, changedAt:data.changed_at}
}

async function orderDetail(admin: Client, orderId: string, includeAudit = false) {
  const [{data: order, error: orderError}, {data: items, error: itemError}, {data: messages, error: messageError},
    {data: invoice, error: invoiceError}] = await Promise.all([
    admin.from('customer_orders').select(ORDER_FIELDS).eq('id', orderId).single(),
    admin.from('customer_order_items').select('product_id,product_name,quantity,unit_label,pieces_per_unit,unit_price,line_total').eq('order_id', orderId).order('id'),
    admin.from('customer_order_messages').select('id,sender,body,created_at').eq('order_id', orderId).order('created_at'),
    admin.from('customer_order_retail_invoices').select('*').eq('order_id',orderId).maybeSingle(),
  ])
  if (orderError || itemError || messageError || invoiceError || !order) return null
  let receipt = null
  if (order.payment_status === 'paid' || order.payment_status === 'refunded') {
    const {data: sale, error: saleError} = await admin.from('daily_sales_online_payments')
      .select('id,payment_method,reference_number,amount,status')
      .eq('customer_order_id', orderId).maybeSingle()
    if (saleError) return null
    if (sale?.status === 'active' && Number(sale.amount) === Number(order.total)) {
      receipt = {sale_id:sale.id, payment_method:sale.payment_method,
        reference_number:sale.reference_number, amount:sale.amount}
      if (order.payment_status === 'refunded') {
        const {data: refund, error: refundError} = await admin.from('daily_sales_online_payments')
          .select('id,payment_method,reference_number,amount,status')
          .eq('refund_of_payment_id', sale.id).maybeSingle()
        if (refundError) return null
        receipt = refund?.status === 'active' && Number(refund.amount) === -Number(order.total)
          ? {...receipt, refund:{id:refund.id, payment_method:refund.payment_method,
            reference_number:refund.reference_number, amount:refund.amount}}
          : null
      }
    }
  }
  let cartEdit = null
  if (CART_EDITS_ENABLED) {
    const {data:revision,error:revisionError} = await admin.from('customer_cart_revisions')
      .select('id,items,subtotal,state,created_at').eq('order_id',orderId).order('created_at',{ascending:false}).order('id',{ascending:false}).limit(1).maybeSingle()
    if (!revisionError) cartEdit = {mode:revision?.state === 'pending' ? 'pending' : orderEditEligibility(order), version:order.updated_at, revision}
  }
  if (!includeAudit) return {...order, items: items || [], messages: messages || [], receipt, retailInvoice:invoice, cartEdit}
  const [{data: events, error: eventError},{data: removal, error: removalError}] = await Promise.all([
    admin.from('customer_order_events')
      .select('id,actor,actor_admin_user_id,old_status,new_status,note,created_at')
      .eq('order_id', orderId).order('created_at').order('id'),
    admin.from('customer_order_retail_invoice_removals').select('id,status,invoice_number,requested_at,reviewed_at,result_action,review_note')
      .eq('order_id',orderId).maybeSingle(),
  ])
  if (eventError || removalError) return null
  const actorIds = [...new Set((events || []).map(event => event.actor_admin_user_id).filter(Boolean))]
  let actorNames = new Map<string,string>()
  if (actorIds.length) {
    const {data: actors, error: actorError} = await admin.from('admin_users')
      .select('id,full_name').in('id', actorIds)
    if (actorError) return null
    actorNames = new Map((actors || []).map(actor => [actor.id, actor.full_name]))
  }
  return {...order, items: items || [], messages: messages || [], receipt, retailInvoice:invoice, retailInvoiceRemoval:removal, cartEdit,
    events:(events || []).map(event => ({...event,
      actor_name:event.actor_admin_user_id ? actorNames.get(event.actor_admin_user_id) || 'Former staff member' : null}))}
}

async function customerOrder(admin: Client, body: Body) {
  const code = cleanText(body.orderCode, 80)
  const accessToken = body.accessToken
  if (!/^RD-[0-9]{4}-[0-9A-F]{12}$/.test(code) || !validAccessToken(accessToken)) return null
  const {data: order} = await admin.from('customer_orders')
    .select('id,access_token_hash').eq('order_code', code).maybeSingle()
  if (!order || order.access_token_hash !== await sha256(accessToken as string)) return null
  return order
}

const previewRoute = createPreviewRouteCache()

async function onlineDeliveryRoute(admin: Client, latitude: number, longitude: number, preview = false) {
  const {data, error} = await admin.from('customer_pickup_locations')
    .select('latitude,longitude').eq('name', ONLINE_DELIVERY_ORIGIN).eq('is_active', true).maybeSingle()
  if (error || !data) throw new Error('Dispatch point unavailable')
  const destination = {latitude,longitude}
  const load = () => roadRoute(data,destination,ROUTE_API_KEY)
  return preview ? previewRoute(data,destination,load) : load()
}

async function handle(admin: Client, request: Request, body: Body, rateSecret: string) {
  const origin = request.headers.get('origin')
  const reply = (status: number, payload: Body) => response(origin, status, payload)
  const action = cleanText(body.action, 40)

  if (action.startsWith('event-')) return handleEventPreorders({
    admin, request, body:{...body,action}, reply, rateSecret, staffIdentity, sha256,
    enabled:Deno.env.get('EVENT_PREORDERS_ENABLED') === 'true',
    siteKey:Deno.env.get('EVENT_PREORDERS_TURNSTILE_SITE_KEY') || TURNSTILE_SITE_KEY,
    secretKey:Deno.env.get('EVENT_PREORDERS_TURNSTILE_SECRET_KEY') || TURNSTILE_SECRET_KEY,
    apiKey:Deno.env.get('OPENROUTESERVICE_API_KEY') || '',
  })

  if (action === 'config') {
    if (Boolean(TURNSTILE_SITE_KEY) !== Boolean(TURNSTILE_SECRET_KEY))
      return reply(503, {ok:false, message:'Checkout verification is temporarily unavailable.'})
    const [{data, error}, control] = await Promise.all([
      admin.from('customer_pickup_locations').select('name,address,is_active').or('is_active.eq.true,pickup_only_enabled.eq.true').order('name'),
      orderingControl(admin),
    ])
    if (error || !control) return reply(503, {ok:false, message:'Ordering configuration is unavailable.'})
    const hasDispatch = (data || []).some(location => location.is_active && location.name === ONLINE_DELIVERY_ORIGIN)
    const pickupLocations = (data || [])
      .filter(({name}) => !onlinePickupTemporarilyPaused(name)).map(({name,address}) => ({name,address,
      hours:Object.hasOwn(PICKUP_HOURS, name) ? PICKUP_HOURS[name] : null}))
      .filter(location => location.hours)
    return reply(200, {ok:true, pickupLocations,
      deliveryAvailable:SUBMISSIONS_ALLOWED_BY_SERVER && DELIVERY_ALLOWED_BY_SERVER && hasDispatch && Boolean(ROUTE_API_KEY),
      deliveryFeeAtCheckout:hasDispatch && Boolean(ROUTE_API_KEY),
      addressSearchAvailable:Boolean(Deno.env.get('OPENROUTESERVICE_API_KEY')),
      deliveryCoverage:DELIVERY_COVERAGE,
      orderingEnabled:control.enabled, phoneVerificationMethod:'staff_call',
      christmasParty: {
        endsAt: new Date(CHRISTMAS_PARTY_END).toISOString(),
        prices: Object.fromEntries(catalog.filter(product => isChristmasPartyItem(product.id))
          .map(product => [product.id, christmasPartyPrice(product.id, product.price)])),
      },
      turnstileSiteKey:TURNSTILE_SITE_KEY})
  }

  if (action === 'address-suggest' || action === 'address-reverse') {
    if (!DELIVERY_ALLOWED_BY_SERVER) return reply(422, {ok:false, message:'Delivery requests are not open yet.'})
    const apiKey = Deno.env.get('OPENROUTESERVICE_API_KEY') || ''
    if (!apiKey) return reply(503, {ok:false, message:'Address lookup is temporarily unavailable.'})
    const rawIp = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || request.headers.get('cf-connecting-ip') || 'unknown'
    const scope = action === 'address-suggest' ? 'address-suggest' : 'address-reverse'
    const [individual,global] = await Promise.all([
      consumeRateLimit(admin,rateSecret,scope,rawIp,60,3600),
      consumeRateLimit(admin,rateSecret,`${scope}-global`,'all',100,21600),
    ])
    if (individual === 'unavailable' || global === 'unavailable') return reply(503, {ok:false, message:'Address lookup is temporarily unavailable.'})
    if (individual === 'limited' || global === 'limited') return reply(429, {ok:false, message:'Address search limit reached. Please try later or place the map pin.'})
    try {
      if (action === 'address-suggest') {
        const query = cleanText(body.query,100)
        if (query.length < 3) return reply(422, {ok:false, message:'Enter at least three characters.'})
        return reply(200,{ok:true, suggestions:await addressSuggestions(query,apiKey)})
      }
      const latitude = Number(body.latitude), longitude = Number(body.longitude)
      if (!validDeliveryPoint(latitude,longitude)) return reply(422, {ok:false, message:'Place the pin within the delivery area.'})
      return reply(200,{ok:true, address:await reverseAddress(latitude,longitude,apiKey)})
    } catch { return reply(503,{ok:false,message:'Address lookup is temporarily unavailable. Confirm the map pin and enter your address.'}) }
  }

  if (action === 'delivery-quote') {
    if (!DELIVERY_ALLOWED_BY_SERVER || !ROUTE_API_KEY || !(await orderingControl(admin))?.enabled)
      return reply(503,{ok:false,message:'Delivery quotes are temporarily unavailable.'})
    const latitude = Number(body.latitude), longitude = Number(body.longitude)
    if (!DELIVERY_COVERAGE.includes(cleanText(body.municipality, 80)) || !validDeliveryPoint(latitude,longitude))
      return reply(422,{ok:false,message:'Choose a covered municipality and place the delivery pin.'})
    const rawIp = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || request.headers.get('cf-connecting-ip') || 'unknown'
    const individual = await consumeRateLimit(admin,rateSecret,'guest-delivery-quote-ip',rawIp,GUEST_QUOTE_IP_LIMIT,GUEST_QUOTE_WINDOW_SECONDS)
    const global = individual === 'allowed'
      ? await consumeRateLimit(admin,rateSecret,'guest-delivery-quote-global','all',GUEST_QUOTE_SHARED_LIMIT,GUEST_QUOTE_WINDOW_SECONDS) : individual
    if (global === 'limited') return reply(429,{ok:false,message:'Too many delivery fee checks. Please try again later.'})
    if (global !== 'allowed') return reply(503,{ok:false,message:'Delivery quotes are temporarily unavailable.'})
    try {
      const route = await onlineDeliveryRoute(admin,latitude,longitude,true)
      return reply(200,{ok:true,roadKm:route.km,deliveryFee:route.fee})
    } catch {
      return reply(503,{ok:false,message:'We couldn’t calculate a driving route. Check the pin or try again.'})
    }
  }

  if (action === 'submit') {
    const control = await orderingControl(admin)
    if (!control?.enabled) return reply(503, {ok:false, message:'Customer ordering is not open yet.'})
    if (Boolean(TURNSTILE_SITE_KEY) !== Boolean(TURNSTILE_SECRET_KEY))
      return reply(503, {ok:false, message:'Checkout verification is temporarily unavailable.'})
    const requestId = body.requestId
    const accessToken = body.accessToken
    if (!validRequestId(requestId) || !validAccessToken(accessToken)) return reply(400, {ok:false, message:'Invalid order request.'})
    const fulfillmentType = body.fulfillmentType
    if (fulfillmentType !== 'pickup' && fulfillmentType !== 'delivery') return reply(422, {ok:false, message:'Choose pickup or delivery.'})
    if (fulfillmentType === 'delivery' && !DELIVERY_ALLOWED_BY_SERVER) return reply(422, {ok:false, message:'Delivery requests are not open yet.'})
    const name = cleanText(body.name, 120)
    const phone = cleanText(body.phone, 20)
    const locationName = cleanText(body.pickupLocation, 120)
    const notes = cleanText(body.notes, 1000)
    const packaging = body.packaging === 'paper_bag' ? 'paper_bag' : 'box'
    const priceTime = Date.now()
    const priced = pricedItems(body.items, catalog.map(product => ({
      ...product, price:christmasPartyPrice(product.id, product.price, priceTime),
    })))
    if (!name || !validPhone(phone) || !priced) return reply(422, {ok:false, message:'Check the customer and order items.'})
    if (christmasPartyPriceChanged(body.items, priced.lines)) return reply(409, {ok:false, message:'Christmas box prices changed. Review the new total before sending your order again.'})
    if (isClosedFulfillmentDate(body.date)) return reply(422, {ok:false, message:CHRISTMAS_CLOSURE_MESSAGE})
    if (isSundayPreorderTooLate(body.date)) return reply(422, {ok:false, message:'Sunday pickup and delivery orders close Friday at 4:00 PM Philippine time. Please choose another date or message Roma’s Donuts about Sunday availability.'})
    const hasPausedProduct = priced.lines.some(line => !isNewOrderProductAvailable(line.id))
    const newYearCutoffReached = isNewYearOrderCutoffReached(body.date)
    if (!newYearCutoffReached && !isOrderDateAllowed(body.date)) return reply(422, {ok:false, message:'Same-day orders are unavailable. Order by 5:00 PM Philippine time for next-day pickup or delivery, or choose a later date.'})
    const forwardedIp = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || ''
    const ipLimit = forwardedIp
      ? await consumeRateLimit(admin, rateSecret, 'submit-ip-hour', forwardedIp, 30, 3600) : 'allowed'
    if (ipLimit === 'unavailable')
      return reply(503, {ok:false, message:'Ordering is temporarily unavailable.'})
    if (ipLimit === 'limited')
      return reply(429, {ok:false, message:'Too many order requests. Please call Roma’s Donuts if you need help.'})
    const accessHash = await sha256(accessToken as string)
    // A retry of an already-saved request must not reroute or replace its original quote.
    if (fulfillmentType === 'delivery' || newYearCutoffReached || hasPausedProduct) {
      const {data:existing,error:existingError} = await admin.from('customer_orders')
        .select('access_token_hash,order_code,fulfillment_type,subtotal,total,delivery_quoted_at')
        .eq('request_id',requestId).maybeSingle()
      if (existingError) return reply(503,{ok:false,message:'Ordering is temporarily unavailable.'})
      if (existing) {
        if (existing.access_token_hash !== accessHash || existing.fulfillment_type !== fulfillmentType)
          return reply(409,{ok:false,message:'The order could not be saved. Please retry with the same request.'})
        return reply(200,{ok:true,orderCode:existing.order_code,subtotal:existing.subtotal,
          total:fulfillmentType === 'pickup' || existing.delivery_quoted_at ? existing.total : null,
          deliveryFeePending:fulfillmentType === 'delivery' && !existing.delivery_quoted_at,reused:true})
      }
    }
    if (newYearCutoffReached) return reply(422, {ok:false, message:NEW_YEAR_ORDER_CUTOFF_MESSAGE})
    if (hasPausedProduct) return reply(422, {ok:false, message:BITES_PAUSE_MESSAGE})
    if (TURNSTILE_SECRET_KEY) {
      const hostname = (() => {try {return new URL(origin || '').hostname} catch {return ''}})()
      if (!await verifyTurnstileToken(body.turnstileToken, TURNSTILE_SECRET_KEY, hostname))
        return reply(422, {ok:false, message:'Security check expired or could not be verified. Please try again.'})
    }
    const phoneKey = normalizePhoneForLimit(phone)
    const phoneHourly = await consumeRateLimit(admin, rateSecret, 'submit-phone-hour', phoneKey, 4, 3600)
    const phoneDaily = phoneHourly === 'allowed'
      ? await consumeRateLimit(admin, rateSecret, 'submit-phone-day', phoneKey, 10, 86400) : phoneHourly
    if (phoneHourly === 'unavailable' || phoneDaily === 'unavailable')
      return reply(503, {ok:false, message:'Ordering is temporarily unavailable.'})
    if (phoneHourly === 'limited' || phoneDaily === 'limited')
      return reply(429, {ok:false, message:'Too many order requests. Please call Roma’s Donuts if you need help.'})
    let scheduledAt: string | null = null
    let details: Record<string, unknown> = {}
    if (fulfillmentType === 'pickup') {
      if (onlinePickupTemporarilyPaused(locationName))
        return reply(422, {ok:false, message:'St. Albert School pickup reopens January 4. Choose another pickup location.'})
      const {data: pickup, error: pickupError} = await admin.from('customer_pickup_locations')
        .select('name,address').eq('name', locationName).or('is_active.eq.true,pickup_only_enabled.eq.true').maybeSingle()
      if (pickupError || !pickup?.address) return reply(422, {ok:false, message:'This pickup point is not available yet.'})
      scheduledAt = validatePickupSchedule(pickup.name, body.date, body.time)
      if (!scheduledAt) return reply(422, {ok:false, message:'Choose a pickup time within this location’s open days and hours.'})
      details = {p_pickup_location:pickup.name, p_pickup_address:pickup.address}
    } else {
      const municipality = cleanText(body.municipality, 80)
      const address = cleanText(body.address, 300)
      const landmark = cleanText(body.landmark, 200)
      const latitude = Number(body.latitude)
      const longitude = Number(body.longitude)
      if (!DELIVERY_COVERAGE.includes(municipality) || address.length < 8 || landmark.length < 3
        || !Number.isFinite(latitude) || !Number.isFinite(longitude)
        || latitude < 15.7 || latitude > 16.3 || longitude < 120.0 || longitude > 120.7) {
        return reply(422, {ok:false, message:'Enter a covered municipality, full address, landmark, and a nearby map pin. Staff will confirm the exact service area.'})
      }
      scheduledAt = validateSchedule(body.date, body.time)
      if (!scheduledAt) return reply(422, {ok:false, message:'Choose a delivery request date and time at least one day ahead, between 8:00 AM and 8:00 PM.'})
      const expectedFee = body.expectedDeliveryFee
      if (typeof expectedFee !== 'number' || !Number.isSafeInteger(expectedFee) || expectedFee < 80)
        return reply(422,{ok:false,code:'delivery_quote_required',message:'Check the delivery fee before sending your request.'})
      let route
      try { route = await onlineDeliveryRoute(admin,latitude,longitude) }
      catch { return reply(503,{ok:false,message:'The delivery fee couldn’t be verified. Please try again.'}) }
      if (route.fee !== expectedFee)
        return reply(409,{ok:false,code:'delivery_quote_changed',message:'The delivery fee changed. Check the new fee before sending.'})
      details = {p_municipality:municipality, p_address:address, p_landmark:landmark,
        p_latitude:latitude, p_longitude:longitude,
        p_origin_location:ONLINE_DELIVERY_ORIGIN, p_road_km:route.km, p_expected_fee:route.fee}
    }
    if (isNewYearOrderCutoffReached(body.date)) return reply(422, {ok:false, message:NEW_YEAR_ORDER_CUTOFF_MESSAGE})
    const dateYear = new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Manila', year:'numeric'}).format(new Date())
    const code = `RD-${dateYear}-${crypto.randomUUID().replaceAll('-', '').slice(0,12).toUpperCase()}`
    const {data, error} = await admin.rpc(
      fulfillmentType === 'pickup' ? 'customer_submit_pickup_order' : 'customer_submit_quoted_delivery_order', {
      p_request_id:requestId, p_access_token_hash:accessHash,
      p_order_code:code, p_customer_name:name, p_customer_phone:phone,
      p_scheduled_at:scheduledAt, p_packaging:packaging, p_notes:notes,
      p_subtotal:priced.subtotal, p_items:priced.lines, ...details,
    })
    if (error?.code === 'P0001' && error.message === 'Customer ordering is closed') {
      return reply(503, {ok:false, message:'Customer ordering is not open yet.'})
    }
    if (error || !data?.[0]) return reply(409, {ok:false, message:'The order could not be saved. Please retry with the same request.'})
    const {data:saved} = await admin.from('customer_orders').select('fulfillment_type,subtotal,total,delivery_quoted_at')
      .eq('id',data[0].id).single()
    if (!saved) return reply(503, {ok:false, message:'Order receipt is temporarily unavailable.'})
    if (saved.fulfillment_type !== fulfillmentType) return reply(409, {ok:false, message:'This request ID belongs to a different order type.'})
    return reply(200, {ok:true, orderCode:data[0].order_code, subtotal:saved.subtotal,
      total:fulfillmentType === 'delivery' && !saved.delivery_quoted_at ? null : saved.total,
      deliveryFeePending:fulfillmentType === 'delivery' && !saved.delivery_quoted_at,
      reused:data[0].reused})
  }

  if (action === 'customer-cart-quote' || action === 'customer-cart-save') {
    if (!CART_EDITS_ENABLED) return reply(404,{ok:false,message:'Cart editing is not available yet.'})
    const owned = await customerOrder(admin,body)
    if (!owned) return reply(404,{ok:false,message:'Order not found.'})
    const limit = await consumeRateLimit(admin,rateSecret,'cart-edit-per-order',owned.id,22,600)
    if (limit !== 'allowed') return reply(limit === 'limited' ? 429 : 503,{ok:false,message:'Cart editing is temporarily unavailable. Try again shortly.'})
    const control = await orderingControl(admin)
    if (!control?.enabled) return reply(503,{ok:false,message:'Online ordering is closed. Please contact Roma’s team.'})
    const detail = await orderDetail(admin,owned.id)
    if (!detail) return reply(503,{ok:false,message:'Could not load this cart. Try again.'})
    if (!detail.cartEdit || !['direct','staff_review'].includes(detail.cartEdit.mode))
      return reply(409,{ok:false,message:detail.cartEdit?.mode==='pending'?'Your revised cart is already waiting for staff review.':'The edit window has closed or this order can no longer be edited.'})
    if (body.version !== detail.updated_at) return reply(409,{ok:false,message:'Your order changed. Refresh it and review again.'})
    const prior = new Map(detail.items.map(item=>[item.product_id,item]))
    const menu = catalog.map(p=>({...p,price:christmasPartyPrice(p.id,p.price,Date.now())}))
    const cartCatalog = menu.map(p=>prior.has(p.id) ? {...p,price:Number(prior.get(p.id)?.unit_price)} : p)
    for (const [id,item] of prior) if (!menu.some(p=>p.id===id))
      cartCatalog.push({id,name:item.product_name,unitLabel:item.unit_label,piecesPerUnit:item.pieces_per_unit,price:Number(item.unit_price)} as typeof cartCatalog[number])
    if (!Array.isArray(body.items) || body.items.some(line=>line && !menu.some(p=>p.id===line.id) && line.quantity>(prior.get(line.id)?.quantity??0)))
      return reply(422,{ok:false,message:'An unavailable item cannot be added. Check the cart and try again.'})
    const priced = pricedItems(body.items,cartCatalog)
    if (!priced) return reply(422,{ok:false,message:'Keep at least one item and check the quantities.'})
    if (priced.lines.length===detail.items.length && priced.lines.every(line=>prior.get(line.id)?.quantity===line.quantity))
      return reply(422,{ok:false,message:'Change a quantity or add an item first.'})
    const deliveryFee=Number(detail.delivery_fee)
    if (action === 'customer-cart-quote') return reply(200,{ok:true,mode:detail.cartEdit.mode,subtotal:priced.subtotal,deliveryFee,total:priced.subtotal+deliveryFee})
    if (body.expectedSubtotal !== priced.subtotal || body.expectedMode !== detail.cartEdit.mode)
      return reply(409,{ok:false,message:'The total or order status changed. Review your cart again.'})
    const {data,error} = await admin.rpc('customer_change_cart',{
      p_order_id:owned.id,p_operation:'submit',p_access_hash:owned.access_token_hash,p_version:detail.updated_at,
      p_items:priced.lines,p_revision_id:null,p_staff_id:null,p_expected_mode:detail.cartEdit.mode,
    })
    if (error) return reply(409,{ok:false,message:'The revised cart was not saved. Refresh the order and check its status and cutoff.'})
    return reply(200,{ok:true,...data})
  }

  if (action === 'customer-get' || action === 'customer-message') {
    const order = await customerOrder(admin, body)
    if (!order) return reply(404, {ok:false, message:'Order not found.'})
    if (action === 'customer-get') {
      const detail = await orderDetail(admin, order.id)
      return detail ? reply(200, {ok:true, order:detail}) : reply(503, {ok:false, message:'Order is temporarily unavailable.'})
    }
    const message = cleanText(body.message, 500)
    if (!message) return reply(422, {ok:false, message:'Enter a message.'})
    const messageLimit = await consumeRateLimit(admin, rateSecret, 'customer-message', order.id, 20, 600)
    if (messageLimit === 'unavailable') return reply(503, {ok:false, message:'Messaging is temporarily unavailable.'})
    if (messageLimit === 'limited') return reply(429, {ok:false, message:'Too many messages for this order. Please try again later.'})
    const {error} = await admin.from('customer_order_messages').insert({order_id:order.id, sender:'customer', body:message})
    return error ? reply(503, {ok:false, message:'Message could not be saved.'}) : reply(200, {ok:true})
  }

  if (!['staff-list','staff-retail-invoices','staff-get','staff-team-note','staff-status','staff-handoff','staff-phone-confirm','staff-message','staff-pay','staff-advance','staff-return-advance','staff-refund','staff-forecast','staff-ordering-set','staff-delivery-route','staff-delivery-quote','staff-invoice-review','staff-chat-badge','staff-chat-read','staff-cart-review'].includes(action)) return reply(400, {ok:false, message:'Unknown action.'})
  const staff = await staffIdentity(admin, request)
  if (!staff) return reply(403, {ok:false, message:'Authorized ordering staff only.'})
  if (!canPerformStaffAction(staff.accessLevel, action)) {
    return reply(403, {ok:false, message:'Your customer-order access is view only.'})
  }

  if (action === 'staff-chat-badge' || action === 'staff-chat-read') {
    if (!staff.isOwner) return reply(403, {ok:false,message:'Owner access is required for chat alerts.'})
    if (action === 'staff-chat-badge') {
      const {data,error} = await admin.rpc('customer_order_chat_alerts')
      return error ? reply(503,{ok:false,message:'Chat alerts could not be loaded.'}) : reply(200,{ok:true,...data})
    }
    const orderId = cleanText(body.orderId,40)
    const lastSeen = Number(body.lastSeenMessageId)
    if (!validRequestId(orderId) || !Number.isSafeInteger(lastSeen) || lastSeen<1)
      return reply(422,{ok:false,message:'Open the order chat before marking it read.'})
    const seen = await admin.from('customer_order_messages').select('id').eq('order_id',orderId).eq('id',lastSeen).eq('sender','customer').maybeSingle()
    if (seen.error || !seen.data) return reply(409,{ok:false,message:'Refresh the chat and try again.'})
    const {error} = await admin.from('customer_order_messages').update({read_by_staff_at:new Date().toISOString()})
      .eq('order_id',orderId).eq('sender','customer').is('read_by_staff_at',null).lte('id',lastSeen)
    return error ? reply(503,{ok:false,message:'Chat could not be marked read.'}) : reply(200,{ok:true})
  }

  if (action === 'staff-ordering-set') {
    const version = body.expectedVersion
    if (!Number.isSafeInteger(version) || version < 0 || typeof body.enabled !== 'boolean') {
      return reply(400, {ok:false, message:'Refresh the ordering status and try again.'})
    }
    if (body.enabled && !SUBMISSIONS_ALLOWED_BY_SERVER) {
      return reply(409, {ok:false, message:'Ordering is locked closed by the server. Contact the owner.'})
    }
    const {data, error} = await admin.rpc('customer_set_ordering_enabled', {
      p_actor_admin_user_id:staff.id, p_expected_version:version, p_enabled:body.enabled,
    })
    if (error || data !== true) return reply(409, {ok:false, message:'Ordering status changed. Refresh and try again.'})
    const control = await orderingControl(admin)
    return control ? reply(200, {ok:true, orderingControl:control})
      : reply(503, {ok:false, message:'Ordering changed, but its status could not be read. Refresh the page.'})
  }

  if (action === 'staff-forecast') {
    const date = cleanText(body.date, 10)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || new Date(`${date}T00:00:00Z`).toISOString().slice(0,10) !== date) {
      return reply(400, {ok:false, message:'Choose a valid production date.'})
    }
    const nextDate = new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0,10)
    const {data:orders, error:orderError} = await admin.from('customer_orders')
      .select('id,order_code,status,scheduled_at,phone_verified_at')
      .in('status', ['accepted','preparing','ready','out_for_delivery','completed'])
      .not('phone_verified_at', 'is', null)
      .gte('scheduled_at', `${date}T00:00:00+08:00`)
      .lt('scheduled_at', `${nextDate}T00:00:00+08:00`)
      .order('id').limit(501)
    if (orderError || !orders || orders.length > 500) return reply(503, {ok:false, message:'Online forecast is unavailable or exceeds its safe order limit.'})
    const items = []
    for (let offset = 0; offset < orders.length; offset += 25) {
      const ids = orders.slice(offset, offset + 25).map(order => order.id)
      const {data:batch, error:itemError} = await admin.from('customer_order_items')
        .select('order_id,product_id,product_name,quantity,pieces_per_unit').in('order_id', ids).limit(1001)
      if (itemError || !batch || batch.length > 1000) return reply(503, {ok:false, message:'Online forecast items are unavailable or exceed their safe limit.'})
      items.push(...batch)
    }
    return reply(200, {ok:true, date, orders, items})
  }

  if (action === 'staff-retail-invoices') {
    const bounds = retailInvoiceDayBounds(body.day)
    const offset = body.offset ?? 0
    if (!bounds || !Number.isSafeInteger(offset) || offset < 0)
      return reply(400, {ok:false, message:'Choose a valid invoice delivery date.'})
    if (body.register === 'voided') {
      if (body.day !== 'all') return reply(400,{ok:false,message:'Use all dates for the invoice audit register.'})
      // Match the existing owner-only invoice-removal workflow; do not return raw snapshots.
      if (!staff.isOwner || staff.accessLevel !== 'full')
        return reply(200,{ok:true,retailInvoices:[],hasMore:false})
      const {data,error} = await admin.from('customer_order_retail_invoice_removals')
        .select('id,order_id,invoice_number,result_action,reviewed_at,customer_name:invoice_snapshot->>customer_name,scheduled_at:invoice_snapshot->>scheduled_at,total:invoice_snapshot->total,fulfillment_type:invoice_snapshot->>fulfillment_type')
        .eq('status','approved').in('result_action',['deleted','voided'])
        .order('reviewed_at',{ascending:false}).order('id',{ascending:false}).range(offset,offset+100)
      if (error || !data) return reply(503,{ok:false,message:'Voided online invoices could not be loaded.'})
      return reply(200,{ok:true,retailInvoices:data.slice(0,100),hasMore:data.length>100})
    }
    const query = admin.from('customer_order_retail_invoices')
      .select('id,order_id,invoice_number,customer_name,scheduled_at,issued_at,fulfillment_type,total,customer_orders!inner(event_preorder_id,status,payment_status,advance_payment_amount,advance_payment_version)')
      .eq('status','active')
      .order('scheduled_at',{ascending:false}).order('id',{ascending:false})
    if (!staff.isOwner) query.is('customer_orders.event_preorder_id',null)
    if (bounds.start && bounds.end) query.gte('scheduled_at',bounds.start).lt('scheduled_at',bounds.end)
    const {data,error} = await query.range(offset,offset+100)
    if (error || !data) return reply(503,{ok:false,message:'Online invoices could not be loaded.'})
    return reply(200,{ok:true,retailInvoices:data.slice(0,100),hasMore:data.length>100,canRecordPayments:staff.accessLevel==='full'})
  }

  if (action === 'staff-list') {
    const orderKind = ['regular','event'].includes(body.orderKind) ? body.orderKind : 'all'
    if(orderKind==='event'&&!staff.isOwner)return reply(403,{ok:false,message:'Event order owner access is required.'})
    const scoped = (query: any) => orderKind==='regular'||!staff.isOwner ? query.is('event_preorder_id',null)
      : orderKind==='event' ? query.not('event_preorder_id','is',null) : query
    const invoiceScoped = (query: any) => orderKind==='regular'||!staff.isOwner ? query.is('customer_orders.event_preorder_id',null)
      : orderKind==='event' ? query.not('customer_orders.event_preorder_id','is',null) : query
    const groups = {
      pending:['pending_confirmation'],
      processing:['accepted','preparing','ready','out_for_delivery'],
      reservations:['accepted'],
      awaitingPayment:['completed'],
      completed:['completed'],
      cancelled:['cancelled'],
      declined:['declined'],
    }
    const nextDay=nextManilaDayStart()
    const [groupResults, control, {data:events, error:eventsError}, {data:origins, error:originsError},
      {data:invoiceRemovals,error:removalsError},
      {data:retailInvoices,error:retailInvoicesError,count:retailInvoiceCount}] = await Promise.all([
      Promise.all(Object.entries(groups).map(async ([group,statuses]) => {
        let query=scoped(admin.from('customer_orders').select(ORDER_FIELDS,{count:'exact'})).in('status',statuses)
        if(group==='reservations')query=query.gte('scheduled_at',nextDay)
        else if(group==='processing')query=query.or(`status.neq.accepted,scheduled_at.lt.${nextDay}`)
        if(group==='awaitingPayment')query=query.eq('payment_status','unpaid').order('scheduled_at',{ascending:true})
        else if(group==='completed')query=query.or('payment_status.neq.unpaid,payment_status.is.null')
        if(['pending','processing','reservations'].includes(group))query=query.order('scheduled_at',{ascending:true})
        return {group,result:await query.order('created_at',{ascending:false}).limit(100)}
      })),
      orderingControl(admin),
      admin.from('customer_ordering_control_events')
        .select('id,actor_name,old_enabled,new_enabled,created_at').order('id', {ascending:false}).limit(10),
      admin.from('customer_pickup_locations').select('name,address').eq('is_active',true).not('latitude','is',null).not('longitude','is',null).order('name'),
      staff.isOwner && staff.accessLevel === 'full'
        ? admin.from('customer_order_retail_invoice_removals')
          .select('id,order_id,invoice_number,requested_at,invoice_snapshot')
          .eq('status','pending').order('requested_at',{ascending:false}).limit(100)
        : Promise.resolve({data:[],error:null}),
      invoiceScoped(admin.from('customer_order_retail_invoices')
        .select('id,order_id,invoice_number,status,customer_name,scheduled_at,fulfillment_type,total,issued_at,customer_orders!inner(event_preorder_id)', {count:'exact'}))
        .eq('status','active').order('issued_at',{ascending:false}).limit(100),
    ])
    const unavailable = groupResults.some(({result}) => result.error)
    const orderCounts = Object.fromEntries(groupResults.map(({group,result}) => [group,result.count || 0]))
    orderCounts.voided = orderCounts.cancelled + orderCounts.declined
    const orders = groupResults.flatMap(({result}) => result.data || [])
      .sort((a,b) => Date.parse(b.created_at) - Date.parse(a.created_at))
    if (unavailable || !control || eventsError || originsError || removalsError || retailInvoicesError)
      return reply(503, {ok:false, message:'Order queue or ordering status is unavailable.'})
    const invoiceOrderIds=new Set((retailInvoices||[]).map(row=>row.order_id))
    const unpaidWithoutInvoice=orders.filter(row=>row.status==='completed'&&row.payment_status==='unpaid'&&!invoiceOrderIds.has(row.id)).map(row=>row.id)
    const {data:awaitingInvoices,error:awaitingInvoiceError}=unpaidWithoutInvoice.length
      ? await invoiceScoped(admin.from('customer_order_retail_invoices').select('id,order_id,invoice_number,status,customer_name,scheduled_at,fulfillment_type,total,issued_at,customer_orders!inner(event_preorder_id)')).eq('status','active').in('order_id',unpaidWithoutInvoice).limit(100)
      : {data:[],error:null}
    if(awaitingInvoiceError)return reply(503,{ok:false,message:'Unpaid order invoices are unavailable.'})
    const methods = await orderPaymentMethods(admin,orders)
    return reply(200, {ok:true, orders:orders.map(order=>({...order,payment_method:methods.get(order.id)||null})), orderCounts, accessLevel:staff.accessLevel,
        orderingControl:control, orderingEvents:events || [], deliveryOrigins:origins || [],
        canReviewRetailInvoices:staff.isOwner && staff.accessLevel === 'full',
        pendingRetailInvoiceRemovals:invoiceRemovals || [],
        retailInvoices:[...(retailInvoices||[]),...(awaitingInvoices||[])], retailInvoiceCount:retailInvoiceCount || 0,
        automaticDeliveryQuoteAvailable:Boolean(Deno.env.get('OPENROUTESERVICE_API_KEY'))})
  }
  const orderId = cleanText(body.orderId, 40)
  if (action === 'staff-invoice-review') {
    if (!staff.isOwner || staff.accessLevel !== 'full')
      return reply(403,{ok:false,message:'Only the owner can review retail invoice removals.'})
    const requestId = cleanText(body.requestId,40)
    const decision = cleanText(body.decision,10)
    const note = cleanText(body.note,500)
    if (!validRequestId(requestId) || !['approve','reject'].includes(decision)
      || (decision === 'reject' && note.length < 3))
      return reply(422,{ok:false,message:'Choose a decision and explain any rejection.'})
    const {data,error} = await admin.rpc('customer_review_retail_invoice_removal',{
      p_request_id:requestId,p_decision:decision,p_actor_admin_user_id:staff.id,p_note:note || null,
    })
    return error || !data?.result_action
      ? reply(409,{ok:false,message:'Invoice removal could not be reviewed. Refresh and try again.'})
      : reply(200,{ok:true,...data})
  }
  if (!validRequestId(orderId)) return reply(400, {ok:false, message:'Invalid order ID.'})
  const orderScope = await admin.from('customer_orders').select('event_preorder_id').eq('id',orderId).maybeSingle()
  if(orderScope.error)return reply(503,{ok:false,message:'Order access could not be checked.'})
  if(orderScope.data?.event_preorder_id&&!staff.isOwner)return reply(403,{ok:false,message:'Event order owner access is required.'})
  if (action === 'staff-get') {
    const detail = await orderDetail(admin, orderId, true)
    return detail ? reply(200, {ok:true, order:detail}) : reply(404, {ok:false, message:'Order not found.'})
  }
  if (action === 'staff-cart-review') {
    if (!CART_EDITS_ENABLED) return reply(404,{ok:false,message:'Cart editing is not available yet.'})
    if (!validRequestId(body.revisionId) || (body.decision!=='approve' && body.decision!=='decline'))
      return reply(422,{ok:false,message:'Choose a valid revision and decision.'})
    if (body.decision==='approve') {
      const detail = await orderDetail(admin,orderId)
      if (!detail || !['direct','staff_review'].includes(orderEditEligibility(detail)))
        return reply(409,{ok:false,message:'The cutoff passed or this order can no longer be edited.'})
      if (detail.payment_status!=='unpaid' || Number(detail.advance_payment_amount)>0 || detail.paid_at || detail.refunded_at)
        return reply(409,{ok:false,message:'This order has a payment. Handle the adjustment separately; approval will not charge or refund anyone.'})
    }
    const {data,error} = await admin.rpc('customer_change_cart',{
      p_order_id:orderId,p_operation:body.decision,p_access_hash:null,p_version:null,
      p_items:null,p_revision_id:body.revisionId,p_staff_id:staff.id,p_expected_mode:null,
    })
    if (error) return reply(409,{ok:false,message:'Revision not applied. Reload the order and check its status, invoice, and cutoff.'})
    return reply(200,{ok:true,...data})
  }
  if (action === 'staff-team-note') {
    const note = typeof body.note === 'string' ? body.note.trim() : null
    if (note === null || note.length > 500 || note.includes('\0'))
      return reply(422,{ok:false,message:'Use up to 500 characters for team notes.'})
    const invoice = await admin.from('customer_order_retail_invoices').select('id,status')
      .eq('order_id',orderId).maybeSingle()
    if (invoice.error || !invoice.data || invoice.data.id !== body.invoiceId || invoice.data.status !== 'active')
      return reply(409,{ok:false,message:'Reopen the active invoice before saving notes.'})
    const last = await admin.from('customer_order_events').select('id,note').eq('order_id',orderId)
      .eq('actor','staff').eq('new_status','team_note').order('created_at',{ascending:false})
      .order('id',{ascending:false}).limit(1).maybeSingle()
    if (last.error) return reply(503,{ok:false,message:'Could not check the latest note.'})
    if (last.data?.note === note) return reply(200,{ok:true,noteId:last.data.id})
    if (body.expectedNoteId !== (last.data?.id ?? null) || (!last.data && !note))
      return reply(409,{ok:false,message:'Team notes changed. Reopen the order before editing.'})
    // Append a staff-only event. Empty text clears the printed note while retaining history.
    const {data,error} = await admin.from('customer_order_events').insert({
      order_id:orderId,actor:'staff',actor_admin_user_id:staff.id,new_status:'team_note',note,
    }).select('id').single()
    return error || !data ? reply(503,{ok:false,message:'Could not save team notes.'})
      : reply(200,{ok:true,noteId:data.id})
  }
  if (action === 'staff-phone-confirm') {
    const {data, error} = await admin.rpc('customer_confirm_order_phone', {
      p_order_id:orderId, p_actor_admin_user_id:staff.id,
    })
    return error || data !== true
      ? reply(409, {ok:false, message:'Phone confirmation was not saved. Refresh the order and check its status.'})
      : reply(200, {ok:true})
  }
  if (action === 'staff-delivery-route' || action === 'staff-delivery-quote') {
    if(orderScope.data?.event_preorder_id)return reply(409,{ok:false,message:'The owner-reviewed event delivery quote is locked. Review its event request before creating a replacement order.'})
    const origin = cleanText(body.originLocation, 120)
    if (!origin) return reply(422,{ok:false,message:'Choose a dispatch location.'})
    const apiKey = Deno.env.get('OPENROUTESERVICE_API_KEY') || ''
    const [{data:dispatch,error:dispatchError},{data:destination,error:destinationError}] = await Promise.all([
      admin.from('customer_pickup_locations').select('latitude,longitude').eq('name',origin).eq('is_active',true).maybeSingle(),
      admin.from('customer_orders').select('fulfillment_type,status,delivery_latitude,delivery_longitude,subtotal')
        .eq('id',orderId).maybeSingle(),
    ])
    if (dispatchError || destinationError || !dispatch || !destination
      || destination.fulfillment_type !== 'delivery' || destination.status !== 'pending_confirmation') {
      return reply(409,{ok:false,message:'The dispatch point or order is no longer available. Refresh the order.'})
    }
    let route
    if (apiKey) {
      try {
        route = await roadRoute(dispatch,{latitude:destination.delivery_latitude,longitude:destination.delivery_longitude},apiKey)
      } catch { return reply(503,{ok:false,message:'A road route could not be calculated. Check both pins and try again.'}) }
    } else if (action === 'staff-delivery-quote') {
      const roadKm = Number(body.roadKm)
      if (!Number.isFinite(roadKm) || roadKm < 0 || roadKm > 100 || Math.round(roadKm*1000)!==roadKm*1000) {
        return reply(422,{ok:false,message:'Enter the verified road distance in km, up to three decimals.'})
      }
      route = {km:roadKm}
    } else return reply(503,{ok:false,message:'Automatic road routing is not configured yet.'})
    if (action === 'staff-delivery-route') return reply(200,{ok:true,roadKm:route.km,deliveryFee:route.fee,
      total:Number(destination.subtotal)+route.fee})
    const {data, error} = await admin.rpc('customer_set_delivery_quote', {
      p_order_id:orderId, p_actor_admin_user_id:staff.id,
      p_origin_location:origin, p_road_km:route.km,
    })
    return error || data !== true
      ? reply(409, {ok:false, message:'Delivery quote was not saved. Refresh the order and check its status.'})
      : reply(200, {ok:true})
  }
  if (action === 'staff-handoff') {
    const expected = cleanText(body.expectedStatus,40)
    const fulfillment = cleanText(body.fulfillmentType,20)
    if (!['accepted','preparing','ready','out_for_delivery'].includes(expected) || !['pickup','delivery'].includes(fulfillment))
      return reply(422,{ok:false,message:'Refresh and confirm the correct order handoff.'})
    const {data,error} = await admin.rpc('customer_finish_staff_handoff',{
      p_order_id:orderId,p_expected_status:expected,p_expected_fulfillment:fulfillment,p_actor_admin_user_id:staff.id,
    })
    return error || data !== true
      ? reply(409,{ok:false,message:'Handoff could not be confirmed. Refresh the order before trying again.'})
      : reply(200,{ok:true})
  }
  if (action === 'staff-status') {
    const expected = cleanText(body.expectedStatus, 40)
    const next = cleanText(body.status, 40)
    const note = cleanText(body.note, 500)
    const {data, error} = await admin.rpc('customer_set_order_status', {
      p_order_id:orderId, p_expected_status:expected, p_new_status:next,
      p_actor_admin_user_id:staff.id, p_note:note || null,
    })
    return error || data !== true
      ? reply(409, {ok:false, message:next === 'accepted'
        ? 'For delivery, save the road-distance quote and confirm its full amount with the customer by phone before accepting. Pickup also requires the staff call.'
        : 'Status changed or this transition is not allowed.'})
      : reply(200, {ok:true})
  }
  if (action === 'staff-advance' || action === 'staff-return-advance') {
    const method = cleanText(body.paymentMethod, 40)
    const reference = cleanText(body.referenceNumber, 120)
    const amount = body.amountCentavos
    if (!Number.isSafeInteger(amount) || amount < 1 || amount > 999999999999 ||
      !Number.isSafeInteger(body.expectedAdvanceVersion) || body.expectedAdvanceVersion < 0 ||
      !['Cash','GCash','Maya','Bank Transfer','QR PH'].includes(method) ||
      (method === 'Cash' ? Boolean(reference) : !reference)) {
      return reply(422,{ok:false,message:'Enter a valid amount, payment method and digital reference if required.'})
    }
    const {data,error} = await admin.rpc('customer_record_order_advance',{
      p_order_id:orderId,p_amount:(amount/100).toFixed(2),p_method:method,p_reference:reference||null,
      p_actor:staff.id,p_expected_version:body.expectedAdvanceVersion,p_return:action==='staff-return-advance',
    })
    return error || !Number.isSafeInteger(data)
      ? reply(409,{ok:false,message:'Advance not updated. Refresh the order and check the amount and reference before retrying.'})
      : reply(200,{ok:true,advanceVersion:data})
  }
  if (action === 'staff-pay') {
    const method = cleanText(body.paymentMethod, 40)
    const reference = cleanText(body.referenceNumber, 120)
    if (!['Cash','GCash','Maya','Bank Transfer','QR PH'].includes(method)
      || (method === 'Cash' && reference)
      || (method !== 'Cash' && !reference)) {
      return reply(422, {ok:false, message:'Choose a payment method and enter a digital payment reference when needed.'})
    }
    const amount = body.amountCentavos ?? null
    const version = body.expectedAdvanceVersion ?? null
    if ((amount !== null && (!Number.isSafeInteger(amount) || amount < 1 || amount > 999999999999)) ||
        (version !== null && (!Number.isSafeInteger(version) || version < 0))) {
      return reply(422,{ok:false,message:'Refresh and check the balance before recording payment.'})
    }
    const {data, error} = await admin.rpc('customer_settle_order_balance', {
      p_order_id:orderId, p_method:method, p_reference:reference || null, p_actor:staff.id,
      p_expected_amount:amount===null?null:(amount/100).toFixed(2),p_expected_advance_version:version,
    })
    if (error || !data?.[0]) {
      let invoiceNumber = ''
      // Look up only after the authorized payment request hits the unique index.
      // Never disclose the recorded reference, customer, or amount in the response.
      if (isDuplicatePaymentReference(error) && reference) {
        const {data:existing} = await admin.from('daily_sales_online_payments')
          .select('customer_order_id').eq('payment_method',method).eq('reference_number',reference)
          .or('customer_order_id.not.is.null,refund_of_payment_id.not.is.null').maybeSingle()
        if (existing?.customer_order_id) {
          const {data:invoice} = await admin.from('customer_order_retail_invoices')
            .select('invoice_number').eq('order_id',existing.customer_order_id).eq('status','active').maybeSingle()
          invoiceNumber = invoice?.invoice_number ?? ''
        }
      }
      return reply(409, {ok:false, message:staffPaymentFailure(error,invoiceNumber)})
    }
    return reply(200, {ok:true, saleId:data[0].sale_id, reused:data[0].reused})
  }
  if (action === 'staff-refund') {
    const method = cleanText(body.refundMethod, 40)
    const reference = cleanText(body.referenceNumber, 120)
    const reason = cleanText(body.reason, 500)
    if (!['Cash','GCash','Maya','Bank Transfer','QR PH'].includes(method)
      || (method === 'Cash' && reference)
      || (method !== 'Cash' && !reference)
      || reason.length < 10) {
      return reply(422, {ok:false, message:'Enter the full refund method, digital reference when needed, and a reason of at least 10 characters.'})
    }
    const {data, error} = await admin.rpc('customer_refund_paid_sale', {
      p_order_id:orderId, p_method:method, p_reference:reference || null,
      p_reason:reason, p_actor_admin_user_id:staff.id,
    })
    return error || !data?.[0]
      ? reply(409, {ok:false, message:'Refund was not recorded. Refresh the order and check its payment details.'})
      : reply(200, {ok:true, refundId:data[0].refund_id, reused:data[0].reused})
  }
  const message = cleanText(body.message, 500)
  if (!message) return reply(422, {ok:false, message:'Enter a message.'})
  const {error} = await admin.from('customer_order_messages')
    .insert({order_id:orderId, sender:'staff', sender_admin_user_id:staff.id, body:message})
  return error ? reply(503, {ok:false, message:'Message could not be saved.'}) : reply(200, {ok:true})
}

Deno.serve(async request => {
  const origin = request.headers.get('origin')
  const allowed = (Deno.env.get('PUBLIC_ORDERING_ALLOWED_ORIGINS') || '')
    .split(',').map(value => value.trim()).filter(Boolean)
  if (origin && !allowed.includes(origin)) return response(origin, 403, {ok:false, message:'Origin not allowed.'})
  if (request.method === 'OPTIONS') return new Response(null, {status:204, headers:headers(origin)})
  if (request.method !== 'POST') return response(origin, 405, {ok:false, message:'Method not allowed.'})
  const url = Deno.env.get('SUPABASE_URL') || ''
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || ''
  if (!url || !key) return response(origin, 503, {ok:false, message:'Ordering service is not configured.'})
  const admin = createClient<any>(url, key, {auth:{persistSession:false, autoRefreshToken:false}})
  let text: string | null
  try { text = await readLimitedBody(request, MAX_BODY_BYTES) }
  catch { return response(origin, 400, {ok:false, message:'Request body could not be read.'}) }
  if (text === null) return response(origin, 413, {ok:false, message:'Request too large.'})
  let body: Body
  try { body = JSON.parse(text) }
  catch { return response(origin, 400, {ok:false, message:'Invalid JSON.'}) }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return response(origin, 400, {ok:false, message:'Invalid request.'})
  try { return await handle(admin, request, body, key) }
  catch { return response(origin, 503, {ok:false, message:'Ordering is temporarily unavailable.'}) }
})




