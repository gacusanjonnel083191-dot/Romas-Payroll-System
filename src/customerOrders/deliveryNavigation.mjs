function coordinate(value, max) {
  if (typeof value !== 'number' && typeof value !== 'string') return null
  const text = String(value).trim()
  if (!/^-?(?:\d+(?:\.\d+)?|\.\d+)$/.test(text)) return null
  const numeric = Number(text)
  return Number.isFinite(numeric) && Math.abs(numeric) <= max ? text : null
}

export function deliveryNavigationUrl(latitude, longitude) {
  const lat = coordinate(latitude, 90)
  const lng = coordinate(longitude, 180)
  if (lat === null || lng === null || (Number(lat) === 0 && Number(lng) === 0)) return null
  const params = new URLSearchParams({
    api:'1', destination:`${lat},${lng}`, travelmode:'driving', dir_action:'navigate',
  })
  return `https://www.google.com/maps/dir/?${params}`
}
