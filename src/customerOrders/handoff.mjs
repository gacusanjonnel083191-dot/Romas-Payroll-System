import {handoffAction} from './orderQueueViews.mjs'

export async function confirmOrderHandoff(request,order) {
 if (!order?.id || !handoffAction(order)) throw new Error('This order is not eligible for handoff. Refresh it first.')
 await request('staff-handoff',{orderId:order.id,expectedStatus:order.status,fulfillmentType:order.fulfillment_type})
 try {
  const {order:verified}=await request('staff-get',{orderId:order.id})
  if (verified?.id===order.id && verified.status==='completed' && verified.fulfillment_type===order.fulfillment_type)
   return verified
 } catch {}
 throw new Error('Handoff was submitted, but the new status could not be verified. Refresh the order before trying again.')
}
