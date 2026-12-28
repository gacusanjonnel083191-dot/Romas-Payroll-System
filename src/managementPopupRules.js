export const MANAGEMENT_POPUP_REFERENCE = 'private_management_popup'
function target(query, adminId) {
 return query.eq('admin_user_id',adminId).eq('type','management_note').eq('reference_type',MANAGEMENT_POPUP_REFERENCE)
}
export async function loadManagementPopup(client,adminId){
 if(!adminId)return null
 const {data,error}=await target(client.from('notifications').select('id,title,message,admin_user_id'),adminId)
  .eq('is_read',false).order('created_at',{ascending:false}).limit(1).maybeSingle()
 if(error||!data||data.admin_user_id!==adminId)return null
 return data
}
export async function acknowledgeManagementPopup(client,adminId,notice){
 if(!adminId||!notice?.id||notice.admin_user_id!==adminId)return false
 const {data,error}=await target(client.from('notifications').update({is_read:true}),adminId)
  .eq('id',notice.id).select('id').maybeSingle()
 return !error&&data?.id===notice.id
}
