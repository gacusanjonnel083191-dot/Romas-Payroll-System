import {manilaQueueDate, nextManilaDayStart} from '../../supabase/functions/public-ordering/queue-calendar.mjs'

export const ORDER_QUEUE_VIEWS = [
  {id:'pending', label:'Needs Review'},
  {id:'processing', label:'Ongoing'},
  {id:'reservations', label:'Future Reservations'},
  {id:'completed', label:'Completed'},
  {id:'cancelled', label:'Cancelled'},
  {id:'voided', label:'Voided / Declined'},
]
export const EVENT_QUEUE_VIEWS = [...ORDER_QUEUE_VIEWS,{id:'closed',label:'Closed (legacy)'}]

export function eventQueueStatus(order) {
  const linked = order.linked_order?.status
  if(linked) return linked
  if(order.status==='closed' && ['cancelled','declined'].includes(order.closed_action)) return order.closed_action
  return order.status
}

export function orderQueueView(order, {event=false, now=Date.now()}={}) {
  const status=event?eventQueueStatus(order):order.status
  switch(status){
    case 'requested': case 'quoted': case 'pending_confirmation': return 'pending'
    case 'preparing': case 'ready': case 'out_for_delivery': return 'processing'
    case 'accepted': {
      const scheduled=event?order.linked_order?.scheduled_at:order.scheduled_at
      const future=scheduled?Date.parse(scheduled)>=Date.parse(nextManilaDayStart(now))
        :event && /^\d{4}-\d{2}-\d{2}$/.test(order.event_date||'') && order.event_date>manilaQueueDate(now)
      return future?'reservations':'processing'
    }
    case 'completed': return 'completed'
    case 'cancelled': return 'cancelled'
    case 'declined': case 'voided': return 'voided'
    case 'closed': return 'closed'
    default:return null
  }
}

function scheduleTime(row) {
  const scheduled = row.linked_order?.scheduled_at || row.scheduled_at
  const time = Date.parse(scheduled || (row.event_date && `${row.event_date}T${row.event_time || '00:00:00'}+08:00`))
  return Number.isFinite(time) ? time : Infinity
}

export function bySchedule(a, b) {
  const left = scheduleTime(a), right = scheduleTime(b)
  return left === right ? 0 : left - right
}

export function ordersForView(orders, view, options={}) {
  const context={now:Date.now(),...options}
  const rows=(orders||[]).filter(order=>orderQueueView(order,context)===view)
  return ['pending','processing','reservations'].includes(view) ? rows.sort(bySchedule) : rows
}

export function finalStatusEvent(order) {
  if (!['cancelled','declined','voided'].includes(order?.status)) return null
  const events = [...(order.events || [])].reverse()
  return events.find(event => event.new_status === order.status && event.old_status !== event.new_status)
    || events.find(event => event.new_status === order.status) || null
}
