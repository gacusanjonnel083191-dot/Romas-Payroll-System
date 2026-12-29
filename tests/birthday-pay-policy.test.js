import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { calculateBirthdayPay } from '../src/birthdayPayPolicy.js'
const payroll = { eligible:true,birthDate:'1998-12-13',hireDate:'2026-09-24',payrollStart:'2026-12-11',payrollEnd:'2026-12-25',dailyRate:505 }
test('worked, absent and no-punch birthdays each receive one basic day', () => {
 for (const attendance of ['Completed','Absent',undefined]) {
  assert.equal(calculateBirthdayPay({...payroll,attendance}),505)
 }
})
test('exclude employees not eligible or not hired on the birthday, and birthdays outside this cutoff', () => {
 for (const patch of [{eligible:false},{eligible:null},{hireDate:'2026-12-14'},{birthDate:'1998-12-26'},{dailyRate:0},{birthDate:null}]) {
  assert.equal(calculateBirthdayPay({...payroll,...patch}),0)
 }
})
test('include cutoff endpoints and January birthdays in a December-to-January cutoff', () => {
 assert.equal(calculateBirthdayPay({...payroll,birthDate:'1998-12-11'}),505)
 assert.equal(calculateBirthdayPay({...payroll,birthDate:'1998-12-25',dailyRate:620}),620)
 assert.equal(calculateBirthdayPay({...payroll,birthDate:'1998-01-04',payrollStart:'2026-12-26',payrollEnd:'2027-01-10'}),505)
})
test('uses a valid calendar date without silently shifting a leap-day birthday', () => {
 assert.equal(calculateBirthdayPay({...payroll,birthDate:'2000-02-29',payrollStart:'2027-02-26',payrollEnd:'2027-03-10'}),0)
 assert.equal(calculateBirthdayPay({...payroll,birthDate:'2000-02-29',payrollStart:'2028-02-26',payrollEnd:'2028-03-10'}),505)
})
test('calculator still preserves saved payroll and includes birthday earnings only once', () => {
 const source=fs.readFileSync(new URL('../src/App.jsx',import.meta.url),'utf8')
 assert.match(source,/Saved payroll already exists.*loaded instead of recomputing/)
 assert.match(source,/const birthdayPay = calculateBirthdayPay\(\{[\s\S]{0,230}eligible:birthdayEligibilityById/)
 assert.match(source,/const totalEarnings=moneyRound\(basicPay\+birthdayPay\+overtimePay/)
 assert.match(source,/birthday_pay:moneyRound\(pay.birthdayPay\|\|0\)/)
})
