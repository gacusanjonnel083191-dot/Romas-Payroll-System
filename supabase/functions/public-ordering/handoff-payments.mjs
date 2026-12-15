// Enrich only the already-authorized page. Do not return receipt references.
export async function orderPaymentMethods(admin, orders) {
 const paid = new Map((orders || []).filter(order=>order?.id && order.status==='completed' && order.payment_status==='paid')
  .map(order=>[order.id, Number(order.total)]))
 if (!paid.size) return new Map()
 const {data,error}=await admin.from('daily_sales_online_payments')
  .select('customer_order_id,payment_method,amount')
  .in('customer_order_id',[...paid.keys()]).eq('status','active')
 if (error) return new Map()
 const methods=new Map()
 for (const row of data || []) {
  const total=paid.get(row.customer_order_id)
  if (Number.isFinite(total)&&total>0&&Number(row.amount)===total)
   methods.set(row.customer_order_id,row.payment_method || null)
 }
 return methods
}
