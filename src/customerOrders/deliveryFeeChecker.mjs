import { isDeliveryFeeStaff } from '../../supabase/functions/staff-delivery-fee/access.mjs'

export function canAccessDeliveryFeeChecker(authUser, profile) {
  return Boolean(authUser?.id && profile?.is_active === true &&
    profile.auth_user_id === authUser.id && isDeliveryFeeStaff(profile.id))
}

export async function requestDeliveryFee(client, serviceUrl, publishableKey, action, payload, {signal} = {}) {
  const {data:{session}} = await client.auth.getSession()
  if (!session?.access_token) throw new Error('Sign in to check a delivery fee.')
  const response = await fetch(`${serviceUrl.replace(/\/$/, '')}/functions/v1/staff-delivery-fee`, {
    method:'POST', headers:{'Content-Type':'application/json',apikey:publishableKey,Authorization:`Bearer ${session.access_token}`},
    body:JSON.stringify({action,...payload}), signal:signal ? AbortSignal.any([signal,AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000),
  })
  const result = await response.json().catch(() => ({}))
  if (!response.ok || !result.ok) throw new Error(result.message || 'The delivery fee checker is unavailable.')
  return result
}
