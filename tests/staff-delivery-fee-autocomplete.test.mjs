import test from 'node:test'
import assert from 'node:assert/strict'
import {JSDOM} from 'jsdom'
import {createServer} from 'vite'
import {deliveryDestinationMapUrl} from '../src/customerOrders/deliveryFeeChecker.mjs'

test('map link rejects invalid coordinates and only sends the selected pin', () => {
  for (const destination of [null,{}, {latitude:91,longitude:0}, {latitude:0,longitude:181}, {latitude:'16',longitude:120}, {latitude:0,longitude:NaN}]) {
    assert.equal(deliveryDestinationMapUrl(destination),null)
  }
  assert.equal(deliveryDestinationMapUrl({latitude:0,longitude:0,label:'Not sent'}), 'https://www.google.com/maps/search/?api=1&query=0%2C0')
})

test('automatically shows only current address matches, then calculates the selected route', async () => {
  const dom = new JSDOM('<main class="customer-order-module"></main>',{url:'http://localhost/'})
  globalThis.window = dom.window
  globalThis.document = dom.window.document
  globalThis.HTMLElement = dom.window.HTMLElement
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  const {render,screen,fireEvent,waitFor,act,cleanup} = await import('@testing-library/react')
  const {createElement} = await import('react')
  const server = await createServer({configFile:false, server:{middlewareMode:true}, appType:'custom', optimizeDeps:{noDiscovery:true,include:[]}})
  try {
    const {default:Checker} = await server.ssrLoadModule('/src/customerOrders/DeliveryFeeChecker.jsx')
    const calls = []
    let late
    const request = async (_client,_url,_key,action,payload,options) => {
      calls.push({action,payload,options})
      if (action === 'calculate') return {roadKm:5.2,deliveryFee:110}
      if (payload.query === 'Bonuan') return new Promise(resolve => { late=resolve })
      return {suggestions:[{label:'Malued Barangay Hall',latitude:16.029,longitude:120.335}]}
    }
    render(createElement(Checker,{request}),{container:document.querySelector('main')})
    fireEvent.click(screen.getByRole('button',{name:'Check Delivery Fee'}))
    assert.equal(screen.queryByRole('link',{name:'View on Map'}),null)
    const input = screen.getByLabelText('Delivery address')
    for (const value of ['Bo','Bon','Bonu','Bonuan']) fireEvent.change(input,{target:{value}})
    assert.equal(calls.length,0,'rapid typing should not send one request per character')
    await waitFor(() => assert.equal(calls.length,1),{timeout:2000})
    assert.equal(calls[0].payload.query,'Bonuan')
    fireEvent.change(input,{target:{value:'Malued'}})
    assert.equal(calls[0].options.signal.aborted,true)
    assert.equal(screen.queryByRole('button',{name:'Search Address'}),null)
    const match = await screen.findByRole('button',{name:'Malued Barangay Hall'}, {timeout:2000})
    await act(async () => { late({suggestions:[{label:'Old Bonuan result',latitude:16.07,longitude:120.36}]}) })
    assert.equal(screen.queryByText('Old Bonuan result'),null)
    fireEvent.keyDown(input,{key:'ArrowDown'})
    assert.equal(document.activeElement,match)
    fireEvent.click(match)
    const map = screen.getByRole('link',{name:'View on Map'})
    assert.equal(map.getAttribute('href'),'https://www.google.com/maps/search/?api=1&query=16.029%2C120.335')
    assert.equal(map.getAttribute('target'),'_blank')
    assert.equal(map.getAttribute('rel'),'noopener noreferrer')
    assert.deepEqual(calls.map(call=>call.action),['search','search'])
    fireEvent.click(screen.getByRole('button',{name:'Calculate Fee'}))
    const result = await screen.findByRole('status')
    assert.match(result.textContent,/₱110 delivery fee · 5.2 km by road/)
    assert.deepEqual(calls[2].payload,{latitude:16.029,longitude:120.335})
    fireEvent.change(input,{target:{value:'Ma'}})
    assert.equal(screen.queryByRole('link',{name:'View on Map'}),null)
    assert.equal(screen.queryByText(/₱110/),null)
    assert.equal(screen.queryByRole('button',{name:'Calculate Fee'}),null)
    fireEvent.change(input,{target:{value:'Malued'}})
    await screen.findByRole('button',{name:'Malued Barangay Hall'}, {timeout:2000})
    assert.deepEqual(calls.map(call=>call.action),['search','search','calculate'],'repeated query uses cache')
  } finally {
    cleanup()
    await server.close()
    dom.window.close()
  }
})
