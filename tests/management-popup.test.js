import assert from 'node:assert/strict'
import {test} from 'node:test'
import {loadManagementPopup,acknowledgeManagementPopup} from '../src/managementPopupRules.js'
function mock(data,error=null){
 const calls=[]
 const q={select:x=>{calls.push(['select',x]);return q},update:x=>{calls.push(['update',x]);return q},eq:(...x)=>{calls.push(x);return q},order:()=>q,limit:()=>q,maybeSingle:async()=>({data,error})}
 return [{from:x=>{assert.equal(x,'notifications');return q}},calls]
}
test('requires active account and exact private popup tag; rejects a wrong-account result',async()=>{
 const [client,calls]=mock({id:'test',admin_user_id:'sheryl'})
 assert.equal(await loadManagementPopup(client,undefined),null)
 assert.equal(calls.length,0)
 assert.equal(await loadManagementPopup(client,'other'),null)
 assert.equal((await loadManagementPopup(client,'sheryl')).id,'test')
 assert.deepEqual(calls.slice(-4),[['admin_user_id','sheryl'],['type','management_note'],['reference_type','private_management_popup'],['is_read',false]])
})
test('acknowledgment updates the selected user and exact note only',async()=>{
 const [client,calls]=mock({id:'one'})
 assert.equal(await acknowledgeManagementPopup(client,'other',{id:'one',admin_user_id:'sheryl'}),false)
 assert.equal(calls.length,0)
 assert.equal(await acknowledgeManagementPopup(client,'sheryl',{id:'one',admin_user_id:'sheryl'}),true)
 assert.deepEqual(calls,[['update',{is_read:true}],['admin_user_id','sheryl'],['type','management_note'],['reference_type','private_management_popup'],['id','one'],['select','id']])
})
