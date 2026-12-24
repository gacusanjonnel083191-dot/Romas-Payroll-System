// Sales and POS quantities are BOXES. Only production planning expands them.
export const CHRISTMAS_20_BOX = Object.freeze({
  name:'Christmas Donut Box · 20 pcs', code:'christmas-donut-box-20', printLabel:'Christmas 20pc BOX',
  aliases:[], price:270, pieces:20, premixVariant:'Glazed Circlets',
  components:Object.freeze([
    Object.freeze(['Glazed Circlets',11]), Object.freeze(['Christmas Snowflakes',2]),
    Object.freeze(['Christmas Candy Canes',2]), Object.freeze(['Christmas Snowman',1]),
    Object.freeze(['Christmas Gingerbread',1]), Object.freeze(['Christmas Small Shells',3]),
  ]),
})
export const NEW_YEAR_20_BOX = Object.freeze({
  name:"New Year's Donuts · 20 pcs", code:'new-year-donut-box-20', printLabel:'New Year 20pc BOX',
  aliases:[], price:270, pieces:20, premixVariant:'Glazed Circlets',
  components:Object.freeze([Object.freeze(['Glazed Circlets',20])]),
})
export const SEASONAL_BOXES = Object.freeze([
  Object.freeze({ name:'Christmas Donuts - 6-piece box', code:'SPOOKY-6', printLabel:'Christmas 6pc BOX', aliases:['Spooky Donuts - 6-piece box','Spooky 6pc BOX'], price:160, pieces:6, shells:3, rings:3 }),
  Object.freeze({ name:'Christmas Donuts - 12-piece box', code:'SPOOKY-12', printLabel:'Christmas 12pc BOX', aliases:['Spooky Donuts - 12-piece box','Spooky 12pc BOX'], price:315, pieces:12, shells:5, rings:7 }),
  CHRISTMAS_20_BOX,
  NEW_YEAR_20_BOX,
])
const key = value => String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '')
export function seasonalBoxFor(value) {
  const name = typeof value === 'string' ? value : value?.variant_name || value?.product_name || value?.name
  return SEASONAL_BOXES.find(box => [box.name, box.printLabel, ...box.aliases].some(label => key(label) === key(name))) || null
}
// Existing Christmas records still use their own identities and production recipes.
export function isNewManualInvoiceVariant(value) {
  const box = seasonalBoxFor(value)
  return !box || box.code === NEW_YEAR_20_BOX.code
}
export function assertWholeSeasonalBoxes(items = [], quantityField = 'quantity') {
  for (const item of items) {
    const box = seasonalBoxFor(item)
    if (!box) continue
    const quantity = Number(item[quantityField] ?? 0)
    if (!Number.isSafeInteger(quantity) || quantity < 0) throw new Error(box.name + ' quantities must be whole boxes. Individual pieces are not sold.')
  }
}
export function physicalDonutQuantity(item = {}, quantityField = 'quantity') {
  return (Number(item[quantityField]) || 0) * (seasonalBoxFor(item)?.pieces || 1)
}
export function expandSeasonalProductionItems(items = [], variants = []) {
  return items.flatMap(item => {
    const box = seasonalBoxFor(item)
    if (!box) return [item]
    return (box.components || [['Shells', box.shells], ['Rings', box.rings]]).map(([name, pieces]) => ({
      variant_id:variants.find(variant => key(variant.name || variant.variant_name) === key(name))?.id || null,
      variant_name:name,
      quantity:(Number(item.quantity) || 0) * pieces,
      seasonal_pieces:(Number(item.quantity) || 0) * pieces,
      seasonal_box_name:box.name,
    }))
  })
}
export function seasonalPackingSummary(items = []) {
  return SEASONAL_BOXES.filter(box => !box.components).map(box => {
    const boxes = items.filter(item => seasonalBoxFor(item)?.code === box.code).reduce((sum, item) => sum + (Number(item.quantity) || 0), 0)
    return { ...box, boxes, shellPieces:boxes * box.shells, ringPieces:boxes * box.rings, totalPieces:boxes * box.pieces }
  }).filter(row => row.boxes > 0)
}
