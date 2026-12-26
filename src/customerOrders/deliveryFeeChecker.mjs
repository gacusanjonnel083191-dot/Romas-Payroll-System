import { isDeliveryFeeStaff } from '../../supabase/functions/staff-delivery-fee/access.mjs'

export function canAccessDeliveryFeeChecker(authUser, profile) {
  return Boolean(authUser?.id && profile?.is_active === true &&
    profile.auth_user_id === authUser.id && isDeliveryFeeStaff(profile.id))
}

export function deliveryDestinationMapUrl(destination) {
  const {latitude,longitude} = destination ?? {}
  if (!Number.isFinite(latitude) || Math.abs(latitude) > 90 ||
      !Number.isFinite(longitude) || Math.abs(longitude) > 180) return null
  const url = new URL('https://www.google.com/maps/search/')
  url.searchParams.set('api','1')
  url.searchParams.set('query',latitude + ',' + longitude)
  return url.href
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
