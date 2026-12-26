import { addressSuggestions, roadRoute, validDeliveryPoint } from '../public-ordering/delivery-routing.mjs'
import { consumeRateLimit } from '../public-ordering/rate-limit.mjs'

import { isDeliveryFeeStaff } from './access.mjs'

export const DELIVERY_ORIGIN = 'Dagupan City - Malued (Centrum Gas)'
export const configuredQuoteAction = action => action === 'search' || action === 'calculate'
const result = (status, payload) => ({status, payload})
const failure = (status,message) => result(status,{ok:false,message})

export async function staffDeliveryFee({admin, authUserId, body, routeKey, rateSecret, fetcher = fetch}) {
  if (!authUserId) return failure(401,'Sign in to check a delivery fee.')
  const {data:staff,error} = await admin.from('admin_users').select('id').eq('auth_user_id',authUserId).eq('is_active',true).maybeSingle()
  if (error) return failure(503,'Could not verify staff access. Try again.')
  if (!isDeliveryFeeStaff(staff?.id)) return failure(403,'The delivery fee checker is not available to this account.')
  const {data:permission,error:permissionError} = await admin.from('customer_order_staff_permissions')
    .select('access_level').eq('admin_user_id',staff.id).maybeSingle()
  if (permissionError) return failure(503,'Could not verify staff access. Try again.')
  if (permission?.access_level !== 'full') return failure(403,'Full ordering access is required.')

  const search = body.action === 'search'
  if (!configuredQuoteAction(body.action)) return failure(400,'Unknown delivery checker action.')
  const query = typeof body.query === 'string' ? body.query.trim() : ''
  const {latitude,longitude} = body
  if (search && (query.length < 3 || query.length > 100)) return failure(422,'Enter 3 to 100 address characters.')
  if (!search && (typeof latitude !== 'number' || typeof longitude !== 'number' || !validDeliveryPoint(latitude,longitude)))
    return failure(422,'Choose a delivery address within the service area.')
  if (!routeKey) return failure(503,'Address lookup and road routing are temporarily unavailable.')

  // Explicit searches and quotes only. Separate limits from customer checkout.
  const limit = await consumeRateLimit(admin,rateSecret,search?'staff-fee-address-day':'staff-fee-route-day',staff.id,search?40:25,86400)
  if (limit === 'limited') return failure(429,'This account has reached its daily delivery checker limit. Try again later.')
  if (limit !== 'allowed') return failure(503,'The delivery fee checker is temporarily unavailable.')
  try {
    if (search) return result(200,{ok:true,suggestions:await addressSuggestions(query,routeKey,fetcher)})
    const {data:origin,error:originError} = await admin.from('customer_pickup_locations').select('latitude,longitude')
      .eq('name',DELIVERY_ORIGIN).eq('is_active',true).maybeSingle()
    if (originError || !origin) return failure(503,'The Malued (Centrum Gas) dispatch pin is unavailable.')
    const route = await roadRoute(origin,{latitude,longitude},routeKey,fetcher)
    return result(200,{ok:true,roadKm:route.km,deliveryFee:route.fee})
  } catch {
    return failure(503,search?'Address search is unavailable. Try again shortly.':'No driving route could be calculated. Confirm the address or try again.')
  }
}
