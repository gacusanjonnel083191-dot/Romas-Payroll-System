const authorizedProfileIds = new Set([
  '213df393-6ae8-4e39-bf2a-c767a42d6258',
  '93057d4b-c43f-4a0a-8e4a-82d6674617ce',
  'ecb83890-f0de-4d21-91a0-3e4186db27e9',
])

export const isDeliveryFeeStaff = id => authorizedProfileIds.has(id)
