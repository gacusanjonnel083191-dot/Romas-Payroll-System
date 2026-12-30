// Short-lived, in-memory cache for preview quotes only. No customer identity or persistent storage.
export const GUEST_QUOTE_IP_LIMIT = 60
export const GUEST_QUOTE_SHARED_LIMIT = 100
export const GUEST_QUOTE_WINDOW_SECONDS = 3600

export function createPreviewRouteCache({ttlMs=120_000, maxEntries=128, now=Date.now}={}) {
  const entries = new Map()
  return function previewRoute(origin, destination, load) {
    const key = JSON.stringify([Number(origin.latitude), Number(origin.longitude), Number(destination.latitude), Number(destination.longitude)])
    const time = now()
    for (const [k, entry] of entries) {
      if (entry.expiresAt <= time) entries.delete(k)
    }
    const existing = entries.get(key)
    if (existing) return existing.promise
    if (entries.size >= maxEntries) entries.delete(entries.keys().next().value)
    const entry = {expiresAt:time+ttlMs, promise:null}
    entry.promise = Promise.resolve().then(load).catch(error => {
      if (entries.get(key) === entry) entries.delete(key)
      throw error
    })
    entries.set(key, entry)
    return entry.promise
  }
}
