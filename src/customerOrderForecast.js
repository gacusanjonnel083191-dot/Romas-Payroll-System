import { CHRISTMAS_20_BOX, NEW_YEAR_20_BOX } from './seasonalBoxPolicy.js'

// These are the new photographed gift assortments, not the legacy manual invoice boxes.
const CHRISTMAS_MENU_BOXES = {
  'christmas-gift-box-6': {variant:'Christmas Gift Box 6 pcs (premix weighed separately)',pieces:6},
  'christmas-family-box-12': {variant:'Christmas Family Box 12 pcs (premix weighed separately)',pieces:12},
}
const RING_IDS = new Set([
  'double-choco','nuts-kisses','choco-almonds','choco-nut','green-tealiscious',
  'cookie-crumble','cookies-cream','choco-drizzle','snow-sprinkle',
  'midnight-sprinkles','berry-crown','zigzag-supreme','choco-mallow',
])
const FILLED_IDS = new Set(['chocolate-filled','caramel-filled','bavarian-breeze','strawberry-filled'])
const NAMED_VARIANTS = {
  'bavarian-midnight':'Bavarian Midnight', 'matcha-supreme':'Matcha Supreme',
  fanfans:'Fanfans', 'oreo-dream':'Oreo Dream', 'almond-glitz':'Almond Glitz',
  'lotus-cloud':'Lotus Cloud', 'matcha-pops':'Matcha Pops',
  'strawberry-pops':'Strawberry Pops', 'taro-pops':'Taro Pops',
  'bavarian-bites':'Bavarian Bites', 'bavarian-pops':'Bavarian Pops',
  'choco-balls':'Choco Balls', 'choco-lollisticks':'Choco Lollisticks',
  'giant-donut':'Giant Donut', shells:'Shells', rings:'Rings', 'glazed-circlets':'Glazed Circlets', 'm-puff':'M-Puff', biscoreo:'Biscoreo',
}

export function productionVariantForProduct(productId) {
  const id = String(productId || '').trim().replace(/^event-(?:extra-)?/,'')
  if (Object.hasOwn(CHRISTMAS_MENU_BOXES,id)) return CHRISTMAS_MENU_BOXES[id].variant
  if (id === CHRISTMAS_20_BOX.code) return CHRISTMAS_20_BOX.name
  if (id === NEW_YEAR_20_BOX.code) return NEW_YEAR_20_BOX.premixVariant
  if (id === 'assorted-bites-62') return 'Assorted Bites'
  if (id === 'assorted-rings-6' || id === 'assorted-rings-12') return 'Rings'
  if (id === 'assorted-circlets-12' || id === 'assorted-circlets-20') return 'Glazed Circlets'
  if (RING_IDS.has(id)) return 'Rings'
  if (FILLED_IDS.has(id)) return 'Shells'
  if (id.startsWith('circlet-')) return 'Glazed Circlets'
  const baseId = id.replace(/-(?:6|12|15|20|30|60)$/, '')
  return NAMED_VARIANTS[baseId] || null
}

export function summarizeAcceptedOnlineOrders(payload, requestedDate) {
  if (!payload?.ok || payload.date !== requestedDate || !Array.isArray(payload.orders) || !Array.isArray(payload.items)) {
    throw new Error('Online forecast response is incomplete.')
  }
  const orderIds = new Set()
  for (const order of payload.orders) {
    if (!order?.id || orderIds.has(order.id)) throw new Error('Online forecast contains a duplicate or missing order ID.')
    if (!['accepted','preparing','ready','out_for_delivery','completed'].includes(order.status)) {
      throw new Error('Online forecast contains an order that is not accepted.')
    }
    if (new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Manila', year:'numeric', month:'2-digit', day:'2-digit'}).format(new Date(order.scheduled_at)) !== requestedDate) {
      throw new Error('Online forecast contains an order for another production date.')
    }
    orderIds.add(order.id)
  }
  const piecesByVariant = new Map()
  const unallocatedPiecesByVariant = new Map()
  const ordersWithItems = new Set()
  const itemKeys = new Set()
  let totalPieces = 0
  let christmas20BoxCount = 0
  let newYear20BoxCount = 0
  for (const item of payload.items) {
    if (!orderIds.has(item?.order_id)) throw new Error('Online forecast contains an item outside the selected orders.')
    const itemKey = `${item.order_id}:${item.product_id}`
    if (itemKeys.has(itemKey)) throw new Error('Online forecast contains a duplicate item snapshot.')
    itemKeys.add(itemKey)
    ordersWithItems.add(item.order_id)
    if (['event-service-design','event-service-addons'].includes(item.product_id) && item.pieces_per_unit===0 && item.quantity===1) continue
    const eventBox = /^event-(?:extra-)?christmas-donuts-(6|12)-piece-box$/.exec(item.product_id)
    if(eventBox){
      const boxes=Number(item.quantity)*Number(item.pieces_per_unit)
      if(!Number.isSafeInteger(boxes)||boxes<1)throw new Error('Invalid event box quantities.')
      const shellPieces=boxes*(eventBox[1]==='6'?3:5),ringPieces=boxes*(eventBox[1]==='6'?3:7)
      piecesByVariant.set('Shells',(piecesByVariant.get('Shells')||0)+shellPieces)
      piecesByVariant.set('Rings',(piecesByVariant.get('Rings')||0)+ringPieces)
      totalPieces+=shellPieces+ringPieces
      continue
    }
    const variant = productionVariantForProduct(item.product_id)
    const quantity = Number(item.quantity)
    const piecesPerUnit = Number(item.pieces_per_unit)
    if (!variant || !Number.isSafeInteger(quantity) || quantity <= 0 || !Number.isSafeInteger(piecesPerUnit) || piecesPerUnit <= 0) {
      throw new Error(`Online forecast cannot classify ${item?.product_name || item?.product_id || 'an item'}.`)
    }
    if (item.product_id === CHRISTMAS_20_BOX.code && piecesPerUnit !== CHRISTMAS_20_BOX.pieces) {
      throw new Error('Christmas Donut Box must have 20 pieces per box.')
    }
    if (item.product_id === NEW_YEAR_20_BOX.code) {
      if (piecesPerUnit !== NEW_YEAR_20_BOX.pieces) throw new Error('New Year box must have 20 pieces per box.')
      newYear20BoxCount += quantity
    }
    const menuBox = Object.hasOwn(CHRISTMAS_MENU_BOXES,item.product_id) ? CHRISTMAS_MENU_BOXES[item.product_id] : null
    if (menuBox && piecesPerUnit !== menuBox.pieces) {
      throw new Error(`Christmas box must have ${menuBox.pieces} pieces per box.`)
    }
    const pieces = quantity * piecesPerUnit
    if (!Number.isSafeInteger(pieces)) throw new Error('Online forecast quantity is too large.')
    if (item.product_id === CHRISTMAS_20_BOX.code) {
      christmas20BoxCount += quantity
      for (const [name, perBox] of CHRISTMAS_20_BOX.components) {
        piecesByVariant.set(name, (piecesByVariant.get(name) || 0) + quantity * perBox)
      }
    } else {
      piecesByVariant.set(variant, (piecesByVariant.get(variant) || 0) + pieces)
    }
    if (String(item.product_id).startsWith('assorted-')) {
      unallocatedPiecesByVariant.set(variant, (unallocatedPiecesByVariant.get(variant) || 0) + pieces)
    }
    totalPieces += pieces
  }
  if (ordersWithItems.size !== orderIds.size) throw new Error('An accepted online order has no item snapshots.')
  return {orderCount:orderIds.size, totalPieces, christmas20BoxCount, newYear20BoxCount, piecesByVariant:Object.fromEntries(piecesByVariant), unallocatedPiecesByVariant:Object.fromEntries(unallocatedPiecesByVariant)}
}

