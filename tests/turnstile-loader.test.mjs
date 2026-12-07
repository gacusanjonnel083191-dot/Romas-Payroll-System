import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'

test('async Turnstile loader waits for script load without using ready()',async()=>{
 const source=readFileSync(new URL('../customer-ordering-preview/main.js',import.meta.url),'utf8')
 const loader=source.slice(source.indexOf('function loadTurnstile(){'),source.indexOf('async function mountTurnstile(){'))
 const window={}
 let script,appends=0
 const document={createElement:()=>({}),head:{appendChild:s=>{script=s;appends++}}}
 const load=runInNewContext('let turnstileScriptPromise;'+loader+';loadTurnstile',{window,document})
 const first=load()
 window.turnstile={render:()=>1,ready:()=>{throw new Error('ready must not be called for async scripts')}}
 assert.equal(load(),first)
 assert.equal(appends,1)
 script.onload()
 assert.equal(await first,window.turnstile)
 assert.equal(await load(),window.turnstile)
})
