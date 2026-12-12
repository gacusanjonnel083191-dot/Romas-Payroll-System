export const CHRISTMAS_LOOK_END = Date.parse('2027-01-04T00:00:00+08:00');
export const christmasLookActive = (now = Date.now()) => Number(now) < CHRISTMAS_LOOK_END;
