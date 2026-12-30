// One-time fulfillment closures (Asia/Manila calendar dates).
const HOLIDAY_CLOSURE_DATES = new Set([
  '2026-12-23',
  '2026-12-25', '2026-12-26', '2026-12-27',
  '2027-01-01', '2027-01-02', '2027-01-03',
]);
export const LAST_HOLIDAY_CLOSURE_DATE = '2027-01-03';
export const HOLIDAY_CLOSURE_NOTICE = 'Holiday closures: December 23 and 25–27, 2026; January 1–3, 2027.';
export const CHRISTMAS_CLOSURE_MESSAGE = 'Pickup and delivery are unavailable on this date. Please choose another date.';
export const isClosedFulfillmentDate = date => HOLIDAY_CLOSURE_DATES.has(date);

// One-time owner-approved deadline for new December 31 fulfillment requests only.
export const NEW_YEAR_ORDER_CUTOFF_MESSAGE = 'December 31 pickup and delivery orders closed at 3:00 PM Philippine time. Please choose another available date.';
export const isNewYearOrderCutoffReached = (date, now = new Date()) =>
  date === '2026-12-31' && now.getTime() >= Date.parse('2026-12-30T15:00:00+08:00');
