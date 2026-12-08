const MANILA_OFFSET_MS = 8 * 60 * 60 * 1000
export const manilaQueueDate = (now=Date.now()) => new Date(Number(now)+MANILA_OFFSET_MS).toISOString().slice(0,10)
export const nextManilaDayStart = (now=Date.now()) =>
  new Date(Date.parse(manilaQueueDate(now)+'T00:00:00+08:00')+86400000).toISOString()
