import {isOrderDateAllowed} from './rules.mjs';
import {isClosedFulfillmentDate} from './fulfillment-closure.mjs';

const phDate = new Intl.DateTimeFormat('en-CA', {
  timeZone:'Asia/Manila', year:'numeric', month:'2-digit', day:'2-digit',
});
const pastPreparation = new Set(['preparing','ready','out_for_delivery','completed','cancelled','declined','delivered','picked_up']);

export function orderEditEligibility(order, now = new Date()) {
  if (!order || order.event_preorder_id || !['delivery','pickup'].includes(order.fulfillment_type)) return 'not_supported';
  if (!['pending_confirmation','accepted'].includes(order.status)) return pastPreparation.has(order.status) ? 'locked' : 'not_supported';
  if (typeof order.scheduled_at !== 'string') return 'locked';
  const scheduled = new Date(order.scheduled_at);
  if (!Number.isFinite(scheduled.getTime()) || !(now instanceof Date) || !Number.isFinite(now.getTime())) return 'locked';
  const date = phDate.format(scheduled);
  if (isClosedFulfillmentDate(date)) return 'closed';
  if (!isOrderDateAllowed(date, now)) return 'cutoff_passed';
  if (order.payment_status !== 'unpaid' || order.advance_payment_amount == null || Number(order.advance_payment_amount) !== 0 || order.paid_at || order.refunded_at || order.status === 'accepted') return 'staff_review';
  return 'direct';
}
