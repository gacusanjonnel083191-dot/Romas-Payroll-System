import { deliveryFeeForDistance } from '../../supabase/functions/public-ordering/delivery-routing.mjs'

const checkerAccounts = new Set([
  '213df393-6ae8-4e39-bf2a-c767a42d6258',
  '93057d4b-c43f-4a0a-8e4a-82d6674617ce',
  'ecb83890-f0de-4d21-91a0-3e4186db27e9',
])

export function canAccessDeliveryFeeChecker(authUser, profile) {
  return Boolean(authUser?.id && profile?.is_active === true &&
    profile.auth_user_id === authUser.id && checkerAccounts.has(profile.id))
}

export function checkDeliveryFee(input) {
  const value = String(input ?? '').trim()
  if (!/^\d+(?:\.\d{1,3})?$/.test(value)) return null
  const km = Number(value)
  if (!Number.isFinite(km) || km > 100) return null
  return { km, fee: deliveryFeeForDistance(km) }
}
