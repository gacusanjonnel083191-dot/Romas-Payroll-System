import test from 'node:test'
import assert from 'node:assert/strict'
import handler from '../api/supervisor-ai-intent.js'

function response() {
  return {
    statusCode:0, headers:{},
    setHeader(name,value) { this.headers[name]=value; return this },
    status(code) { this.statusCode=code; return this },
    json(value) { this.body=value; return this }
  }
}

test('model runs only after verified pilot access and returns classification only',async()=>{
  const originalFetch=globalThis.fetch
  const originalKey=process.env.OPENAI_API_KEY
  const calls=[]
  try {
    process.env.OPENAI_API_KEY='test-existing-key'
    globalThis.fetch=async (url,options) => {
      calls.push({url,options})
      if (url.includes('/rpc/')) return {ok:false,status:403}
      throw new Error('Model must not be called')
    }
    const denied=response()
    await handler({method:'POST',headers:{authorization:'Bearer user-jwt','x-roma-supabase-key':'public-key'},body:{phrase:'create PO for Artson'}},denied)
    assert.equal(denied.statusCode,403)
    assert.equal(calls.length,1)
    calls.length=0
    globalThis.fetch=async (url,options) => {
      calls.push({url,options})
      if (url.includes('/rpc/')) return {ok:true,status:200,json:async()=>true}
      return {ok:true,status:200,json:async()=>({output_text:JSON.stringify({intent:'schedule',supplier:'',employee:'Carlo',time:'06:00',end_time:'14:00',date:'',document:''})})}
    }
    const accepted=response()
    await handler({method:'POST',headers:{authorization:'Bearer user-jwt','x-roma-supabase-key':'public-key'},body:{phrase:'create editable PO for Artson'}},accepted)
    assert.equal(accepted.statusCode,200)
    assert.equal(accepted.body.intent,'purchase_order')
    assert.equal(accepted.body.interpreted_locally,true)
    assert.equal(calls.length,1,'common requests avoid billable model calls')
    const attendance=response()
    await handler({method:'POST',headers:{authorization:'Bearer user-jwt','x-roma-supabase-key':'public-key'},body:{phrase:'change the time in of Carlo today to 6 am'}},attendance)
    assert.equal(attendance.body.intent,'attendance_time_in')
    assert.equal(attendance.body.time,'06:00')
    assert.equal(calls.length,2)
    const stock=response()
    await handler({method:'POST',headers:{authorization:'Bearer user-jwt','x-roma-supabase-key':'public-key'},body:{phrase:'summarized the low stocks inventory for the supplier Artson'}},stock)
    assert.equal(stock.body.intent,'low_stock_summary')
    assert.equal(calls.length,3)
    const document=response()
    await handler({method:'POST',headers:{authorization:'Bearer user-jwt','x-roma-supabase-key':'public-key'},body:{phrase:'prepare a Production Variance Report'}},document)
    assert.equal(document.body.intent,'production_document')
    assert.equal(document.body.document,'PROD-VARIANCE')
    assert.equal(calls.length,4)
    const stockLookup=response()
    await handler({method:'POST',headers:{authorization:'Bearer user-jwt','x-roma-supabase-key':'public-key'},body:{phrase:'show stock of Cake Donuts Premix'}},stockLookup)
    assert.equal(stockLookup.body.intent,'stock_lookup')
    assert.equal(stockLookup.body.item,'cake donuts premix')
    assert.equal(calls.length,5)
    const ambiguous=response()
    await handler({method:'POST',headers:{authorization:'Bearer user-jwt','x-roma-supabase-key':'public-key'},body:{phrase:'please arrange Carlo tomorrow'}},ambiguous)
    assert.equal(ambiguous.body.intent,'schedule')
    assert.equal(calls.length,8)
    assert.ok(calls[6].url.includes('claim_model_call'))
    const modelRequest=JSON.parse(calls[7].options.body)
    assert.equal(modelRequest.store,false)
    assert.equal(modelRequest.max_output_tokens,220)
    assert.equal(modelRequest.text.format.strict,true)
    assert.equal(modelRequest.tools,undefined)
  } finally {
    globalThis.fetch=originalFetch
    if (originalKey===undefined) delete process.env.OPENAI_API_KEY
    else process.env.OPENAI_API_KEY=originalKey
  }
})
