export function philippineAnnouncementTime(value) {
 if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null
 const millis = Date.parse(value + ':00+08:00')
 if (!Number.isFinite(millis)) return null
 // Verifies that Date.parse did not silently normalize invalid calendar inputs.
 if (new Date(millis + 8 * 3600000).toISOString().slice(0,16) !== value) return null
 return new Date(millis).toISOString()
}
