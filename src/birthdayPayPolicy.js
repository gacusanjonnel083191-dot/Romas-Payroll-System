function validDate(value) {
 const date = String(value || '').slice(0,10)
 if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return ''
 const parsed = new Date(date + 'T00:00:00Z')
 return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0,10) === date ? date : ''
}

export function calculateBirthdayPay({ eligible, birthDate, hireDate, payrollStart, payrollEnd, dailyRate } = {}) {
 const birth = validDate(birthDate)
 const start = validDate(payrollStart)
 const end = validDate(payrollEnd)
 const hire = validDate(hireDate)
 const rate = Number(dailyRate)
 if (eligible !== true || !birth || !start || !end || end < start || !Number.isFinite(rate) || rate <= 0) return 0
 const monthDay = birth.slice(5)
 for (let year=Number(start.slice(0,4)); year<=Number(end.slice(0,4)); year++) {
  const birthday = validDate(String(year).padStart(4,'0') + '-' + monthDay)
  if (birthday && birthday >= start && birthday <= end && (!hire || birthday >= hire)) return rate
 }
 return 0
}
