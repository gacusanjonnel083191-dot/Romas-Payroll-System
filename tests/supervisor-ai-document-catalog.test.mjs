import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {productionDocumentCatalog,productionDocumentPrompts} from '../src/features/supervisorAi/productionDocumentCatalog.js'

test('AI document templates match existing production and inventory catalog',async()=>{
  const app=await readFile(new URL('../src/App.jsx',import.meta.url),'utf8')
  const migration=await readFile(new URL('../supabase/migrations/20261201041420_supervisor_ai_pilot.sql',import.meta.url),'utf8')
  assert.equal(new Set(productionDocumentCatalog.map(row=>row.code)).size,productionDocumentCatalog.length)
  for(const row of productionDocumentCatalog){
    assert.ok(productionDocumentPrompts(row.code).length>=3,`Specific fields missing for ${row.code}`)
    assert.ok(app.includes(`code:'${row.code}', name:'${row.title}'`),`App catalog missing ${row.code}`)
    assert.ok(migration.includes(`('${row.code}','${row.title.replaceAll("'","''")}')`),`Migration whitelist missing ${row.code}`)
  }
})
