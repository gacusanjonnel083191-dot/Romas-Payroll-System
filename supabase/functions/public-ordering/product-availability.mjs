// Temporary online menu pause, owner-approved. Existing orders keep catalog snapshots.
const PAUSED_NEW_ORDER_SKUS = new Set(["assorted-bites-62","choco-balls","matcha-pops","strawberry-pops","taro-pops","choco-lollisticks"]);
export const BITES_REOPEN_AT = Date.parse('2027-01-04T00:00:00+08:00');
export const BITES_PAUSE_MESSAGE = 'Some Bites items are unavailable until January 4. Please remove the unavailable items and try again.';
export const isNewOrderProductAvailable = (id, now = Date.now()) =>
  !PAUSED_NEW_ORDER_SKUS.has(id) || now >= BITES_REOPEN_AT;
