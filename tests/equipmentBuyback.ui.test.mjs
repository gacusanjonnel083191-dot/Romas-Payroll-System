import test from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { createServer } from 'vite'
import React from 'react'

const dom=new JSDOM('<!doctype html><html><body></body></html>',{url:'http://localhost'})
globalThis.window=dom.window
globalThis.document=dom.window.document
Object.defineProperty(globalThis,'navigator',{value:dom.window.navigator,configurable:true})
globalThis.HTMLElement=dom.window.HTMLElement
globalThis.MutationObserver=dom.window.MutationObserver

const {render,screen,waitFor,cleanup}=await import('@testing-library/react')
const vite=await createServer({server:{middlewareMode:true,preTransformRequests:false},
  optimizeDeps:{noDiscovery:true,include:[]},appType:'custom',logLevel:'silent'})
const {default:Workspace}=await vite.ssrLoadModule('/src/features/equipmentBuyback/EquipmentBuybackWorkspace.jsx')

const record={id:'test-buyback',reseller_id:'test-outlet',equipment_identifier:'RC-TEST',
  status:'for_approval',form_data:{type:'rolling_cart',inspection:{}}}
const workspace={templates:[],records:[record],resellers:[{id:'test-outlet',name:'Test Outlet'}]}

test.after(async()=>{cleanup();await vite.close();dom.window.close()})
test.afterEach(()=>cleanup())

test('verified staff see one calculator but no owner settlement controls',async()=>{
  const calls=[]
  const supabase={rpc:async(name)=>{calls.push(name);return {data:name==='equipment_buyback_access'
    ?{can_read:true,can_prepare:true,can_approve:false}:workspace}}}
  render(React.createElement(Workspace,{supabase,today:'2026-11-26',userId:'staff-id',inspector:'Myra'}))
  await waitFor(()=>assert.ok(screen.getByRole('heading',{name:'Equipment Buyback'})))
  assert.equal(screen.getAllByRole('region',{name:'Equipment buyback calculator'}).length,1)
  assert.equal(screen.queryByRole('button',{name:'Review offer'}),null)
  assert.equal(screen.queryByRole('button',{name:'Approve exact offer and selections'}),null)
  assert.deepEqual(calls,['equipment_buyback_access','equipment_buyback_workspace'])
})

test('owner sees review controls and unlisted identity is denied',async()=>{
  const owner={rpc:async(name)=>({data:name==='equipment_buyback_access'
    ?{can_read:true,can_prepare:true,can_approve:true}:workspace})}
  const view=render(React.createElement(Workspace,{supabase:owner,today:'2026-11-26',userId:'owner-id',inspector:'Owner'}))
  await waitFor(()=>assert.ok(screen.getByRole('button',{name:'Review offer'})))
  view.unmount()
  const denied={rpc:async()=>({data:{can_read:false,can_prepare:false,can_approve:false}})}
  render(React.createElement(Workspace,{supabase:denied,today:'2026-11-26',userId:'other-id',inspector:'Other'}))
  await waitFor(()=>assert.match(screen.getByRole('alert').textContent,/access denied/i))
  assert.equal(screen.queryByRole('heading',{name:'Equipment Buyback'}),null)
})
