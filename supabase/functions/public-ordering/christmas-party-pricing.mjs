export const CHRISTMAS_PARTY_END = Date.parse('2026-12-16T00:00:00+08:00');
const PROMO_PRICES = Object.freeze({'assorted-circlets-20':250, 'assorted-bites-62':350});
export const isChristmasPartyItem = id => Object.hasOwn(PROMO_PRICES, id);
export const christmasPartyActive = (now = Date.now()) => Number(now) < CHRISTMAS_PARTY_END;
export const christmasPartyPrice = (id, regularPrice, now = Date.now()) =>
  christmasPartyActive(now) && isChristmasPartyItem(id) ? PROMO_PRICES[id] : regularPrice;

// Earlier app versions do not send a price; never use a client price to bill.
export function christmasPartyPriceChanged(requested, pricedLines) {
  return requested.some((line, i) => isChristmasPartyItem(line.id)
    && line.expectedUnitPrice !== undefined
    && line.expectedUnitPrice !== pricedLines[i].price);
}
