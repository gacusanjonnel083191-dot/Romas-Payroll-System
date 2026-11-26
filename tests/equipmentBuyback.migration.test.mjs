import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import { usefulLives,calculateBuyback,centavos } from '../src/features/equipmentBuyback/calculator.mjs'

const migration = new URL('../supabase/migrations/20261126104306_equipment_buyback_workflow.sql', import.meta.url)

test('buyback migration compiles locally and denies unlisted identities', async () => {
  const db = new PGlite()
  try {
    await db.exec(`create role anon; create role authenticated; create schema auth;
      create function auth.uid() returns uuid language sql as $$ select null::uuid $$;
      create table public.admin_users (auth_user_id uuid,role text,is_active boolean);
      create table public.resellers (id uuid primary key,name text,is_active boolean,reseller_account_id uuid);
      create table public.delivery_invoices (id uuid,reseller_id uuid,reseller_name text,invoice_number text,
        total_amount numeric,paid_amount numeric,paid_date date,due_date date,status text,invoice_deletion_request_id uuid);
      create table public.reseller_payments (id uuid default gen_random_uuid(),reseller_id uuid,reseller_name text,
        invoice_id uuid,amount numeric,payment_date date,payment_method text,notes text,recorded_by text);
      create table public.reseller_disputes (invoice_id uuid,status text);
      create table public.rolling_cart_loans (id uuid,reseller_id uuid,borrower_type text,
        cart_identifier text,balance numeric,first_due_date date);
      create table public.reseller_obligations (id uuid,reseller_id uuid,reseller_account_id uuid,reseller_name_snapshot text,description text,
        original_amount numeric,due_date date,status text);
      create table public.reseller_obligation_payments (id uuid default gen_random_uuid(),obligation_id uuid,
        reseller_id uuid,reseller_name_snapshot text,amount numeric,payment_date date,payment_method text,
        reference_number text,notes text,status text default 'active',recorded_by text,recorded_by_user_id uuid,
        constraint reseller_obligation_payments_method_check check (payment_method in ('Cash','Other')));
      create table public.rolling_cart_payments (id uuid default gen_random_uuid(),loan_id uuid,event_type text,
        amount numeric,payment_date date,method text,reference_number text,notes text,recorded_by uuid,
        reverses_payment_id uuid,
        constraint rolling_cart_payments_method_check check (method in ('Cash','Other')));`)
    await db.exec(await readFile(migration, 'utf8'))
    const handoverRaw={daily_sales:[],pos_closings:[],daily_online:[],
      reseller_payments:[{created_at:'2026-02-01T00:00:00+08:00',amount:80,payment_method:'Equipment Buyback Offset'},
        {created_at:'2026-02-01T00:00:00+08:00',amount:20,payment_method:'Cash'}],
      outlet_remittances:[],bank_deposits:[]}
    assert.equal(Number((await db.query('select private.cash_handover_expected($1,$2::jsonb,$3::jsonb) cash',
      ['2026-02-01',JSON.stringify(handoverRaw),'[]'])).rows[0].cash),20)
    const posRaw={...handoverRaw,daily_sales:[{created_at:'2026-02-01T00:00:00+08:00',
      total_walkin:100,total_messenger:0,notes:'SAGS-POS-SHIFT-CLOSING|A|2026-02-01'}],
      pos_cash_receipts:[{received_at:'2026-02-01T00:00:00+08:00',actual_received:5}]}
    assert.equal(Number((await db.query('select private.cash_handover_expected($1,$2::jsonb,$3::jsonb) cash',
      ['2026-02-01',JSON.stringify(posRaw),'[]'])).rows[0].cash),25)
    const access = await db.query('select public.equipment_buyback_access() as access')
    assert.deepEqual(access.rows[0].access, {can_read:false,can_prepare:false,can_approve:false})
    await assert.rejects(db.query('select public.equipment_buyback_workspace()'), /access denied/)
    await assert.rejects(db.query('select public.equipment_buyback_cash_movements($1)',
      ['2026-02-01']),/Owner access required/)
    await db.exec('set role authenticated')
    await assert.rejects(db.query('select * from public.equipment_buybacks'),/permission denied/)
    await db.exec('reset role')
    await assert.rejects(db.query('select public.equipment_buyback_obligations($1)', ['11111111-1111-4111-8111-111111111111']), /access denied/)
    await db.exec(`create or replace function auth.uid() returns uuid language sql as $$
      select '59d5c160-a49c-4fa4-8661-acc05435241e'::uuid $$;
      insert into public.admin_users values ('59d5c160-a49c-4fa4-8661-acc05435241e','owner',true);
      insert into public.resellers values
        ('11111111-1111-4111-8111-111111111111','Outlet A',true,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
        ('22222222-2222-4222-8222-222222222222','Outlet B',true,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
        ('33333333-3333-4333-8333-333333333333','Unrelated',true,null);
      insert into public.delivery_invoices(id,reseller_id,invoice_number,total_amount,paid_amount,due_date,status)
      values ('44444444-4444-4444-8444-444444444444','22222222-2222-4222-8222-222222222222',
        'INV-TEST',100,20,'2026-01-01','partial');
      insert into public.reseller_payments(invoice_id,amount)
      values ('44444444-4444-4444-8444-444444444444',10);
      insert into public.reseller_disputes(invoice_id,status)
      values ('44444444-4444-4444-8444-444444444444','pending');`)
    assert.equal((await db.query('select public.equipment_buyback_access() as access')).rows[0].access.can_approve,true)
    const result = await db.query('select public.equipment_buyback_obligations($1) as result', ['11111111-1111-4111-8111-111111111111'])
    assert.equal(result.rows[0].result.obligations.length,1)
    await db.exec(`insert into public.reseller_obligations(id,reseller_id,reseller_account_id,
      reseller_name_snapshot,description,original_amount,status) values
      ('55555555-4444-4444-8444-555555555555','33333333-3333-4333-8333-333333333333',
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Unrelated',
      'Unusual mother-account obligation',5,'open')`)
    assert.equal((await db.query('select public.equipment_buyback_obligations($1) result',
      ['11111111-1111-4111-8111-111111111111'])).rows[0].result.obligations.length,2)
    await db.exec(`update public.reseller_obligations set status='void'
      where id='55555555-4444-4444-8444-555555555555'`)
    assert.equal(result.rows[0].result.obligations[0].balance,80)
    assert.equal(result.rows[0].result.obligations[0].verified,false)
    assert.equal(result.rows[0].result.obligations[0].disputed,true)
    assert.equal(result.rows[0].result.outlet_ids.length,2)
    const components = Object.entries(usefulLives.rolling_cart).map(([name,life],index)=>({
      id:`part-${index}`,name,life,cost:'100',cost_basis:'actual',evidence:'Synthetic fabricator quote'
    }))
    const saved = await db.query('select public.equipment_buyback_save_template_draft(null,$1,$2,$3::jsonb,$4) id',
      ['rolling_cart','TEST-1',JSON.stringify(components.slice(1)),'Synthetic cost evidence'])
    await assert.rejects(db.query('select public.equipment_buyback_approve_template($1)', [saved.rows[0].id]), /Complete approved component list required/)
    await db.query('select public.equipment_buyback_save_template_draft($1,$2,$3,$4::jsonb,$5)',
      [saved.rows[0].id,'rolling_cart','TEST-1',JSON.stringify(components),'Synthetic cost evidence'])
    await db.query('select public.equipment_buyback_approve_template($1)', [saved.rows[0].id])
    const valuationForm={price:'20000',market:'50000',preparationCost:'1000',marketEvidence:'Synthetic comparable',
      handover:'2026-01-01',inspectionDate:'2026-02-01',inspection:Object.fromEntries(components.map(c=>[c.id,{condition:'serviceable'}]))}
    const sqlValuation=(await db.query('select private.equipment_buyback_valuation($1::jsonb,$2::jsonb) valuation',
      [JSON.stringify(valuationForm),JSON.stringify({components})])).rows[0].valuation
    const jsValuation=calculateBuyback({price:centavos(valuationForm.price),template:{approved:true,
      type:'rolling_cart',version:'TEST-1',components:components.map(c=>({...c,cost:centavos(c.cost)}))},
      handover:valuationForm.handover,inspectionDate:valuationForm.inspectionDate,
      inspection:valuationForm.inspection,market:centavos(valuationForm.market),
      marketEvidence:valuationForm.marketEvidence,preparationCost:centavos(valuationForm.preparationCost)})
    assert.equal(BigInt(sqlValuation.recommended_cents),jsValuation.recommended)
    assert.equal(BigInt(sqlValuation.original_remaining_cents),jsValuation.originalRemaining)
    const withChildren=structuredClone(components)
    withChildren[2].children=[
      {id:'roof-a',name:'Roof sheet',cost:'60',cost_basis:'actual',evidence:'Synthetic quote'},
      {id:'roof-b',name:'Roof frame',cost:'40',cost_basis:'reference',evidence:'Synthetic supplier list'}
    ]
    const childForm=structuredClone(valuationForm)
    delete childForm.inspection['part-2']
    childForm.inspection['roof-a']={condition:'damaged',remarks:'Synthetic damaged sheet'}
    childForm.inspection['roof-b']={condition:'serviceable',replacement:{installed:'2026-01-15',
      cost:'80',companyFunded:'20',fundingSource:'shared',evidence:'Synthetic receipt',approved:true,approvalReference:'Owner-test'}}
    const sqlChild=(await db.query('select private.equipment_buyback_valuation($1::jsonb,$2::jsonb) valuation',
      [JSON.stringify(childForm),JSON.stringify({components:withChildren})])).rows[0].valuation
    const jsChild=calculateBuyback({price:centavos(childForm.price),template:{approved:true,type:'rolling_cart',
      version:'TEST-CHILD',components:withChildren.map(c=>({...c,cost:centavos(c.cost),
        ...(c.children?{children:c.children.map(ch=>({...ch,cost:centavos(ch.cost)}))}:{})}))},
      handover:childForm.handover,inspectionDate:childForm.inspectionDate,
      inspection:Object.fromEntries(Object.entries(childForm.inspection).map(([id,row])=>[id,row.replacement?
        {...row,replacement:{...row.replacement,cost:centavos(row.replacement.cost),
          companyFunded:centavos(row.replacement.companyFunded),approved:true}}:row])),
      market:centavos(childForm.market),marketEvidence:childForm.marketEvidence,
      preparationCost:centavos(childForm.preparationCost)})
    assert.equal(BigInt(sqlChild.recommended_cents),jsChild.recommended)
    assert.equal(BigInt(sqlChild.original_remaining_cents),jsChild.originalRemaining)
    await assert.rejects(db.query('select public.equipment_buyback_save_template_draft($1,$2,$3,$4::jsonb,$5)',
      [saved.rows[0].id,'rolling_cart','TEST-1',JSON.stringify(components),'Changed']), /cannot be edited/)
    await db.exec(`create or replace function auth.uid() returns uuid language sql as $$
      select 'cdafea6e-87c2-49b1-bb62-8480d2cbd27f'::uuid $$;
      insert into public.admin_users values ('cdafea6e-87c2-49b1-bb62-8480d2cbd27f','hr',true);`)
    const myra = (await db.query('select public.equipment_buyback_access() access')).rows[0].access
    assert.equal(myra.can_prepare,true)
    assert.equal(myra.can_approve,false)
    const creditId=(await db.query('select public.equipment_buyback_submit_credit($1,$2,$3,$4) id',
      ['11111111-1111-4111-8111-111111111111','SYNTHETIC-CREDIT-1',5,
        'Synthetic verified overpayment source'])).rows[0].id
    assert.equal((await db.query('select public.equipment_buyback_obligations($1) data',
      ['11111111-1111-4111-8111-111111111111'])).rows[0].data.pending_credits.length,1)
    await assert.rejects(db.query('select public.equipment_buyback_review_credit($1,true,null)',
      [creditId]),/Owner approval required/)
    await assert.rejects(db.query('select public.equipment_buyback_approve_template($1)', [saved.rows[0].id]), /Owner approval required/)
    const form = {...valuationForm,ownershipEvidence:'Synthetic ownership record',
      financingEvidence:'Synthetic loan check'}
    await assert.rejects(db.query(`select public.equipment_buyback_save_draft(null,$1,$2,'rolling_cart',
      'RC-TEST','{}'::jsonb,true)`,['11111111-1111-4111-8111-111111111111',saved.rows[0].id]), /Complete verified inspection evidence/)
    const draft = await db.query(`select public.equipment_buyback_save_draft(null,$1,$2,'rolling_cart',
      'RC-TEST',$3::jsonb,true) id`,['11111111-1111-4111-8111-111111111111',saved.rows[0].id,JSON.stringify(form)])
    const pendingForm=structuredClone(form)
    pendingForm.inspection['part-0'].replacement={installed:'2026-01-15',cost:'50',
      companyFunded:'0',fundingSource:'reseller',evidence:'Synthetic replacement receipt',approved:false}
    const replacementDraft=(await db.query(`select public.equipment_buyback_save_draft(null,$1,$2,'rolling_cart',
      'RC-REPLACED',$3::jsonb,true) id`,['11111111-1111-4111-8111-111111111111',saved.rows[0].id,
      JSON.stringify(pendingForm)])).rows[0].id
    assert.equal((await db.query('select status from public.equipment_buybacks where id=$1', [draft.rows[0].id])).rows[0].status,'for_approval')
    assert.equal((await db.query('select count(*)::int count from public.equipment_buyback_events')).rows[0].count,2)
    const marketForm=structuredClone(form)
    marketForm.marketEvidence=''
    const marketDraft=(await db.query(`select public.equipment_buyback_save_draft(null,$1,$2,
      'rolling_cart','RC-MARKET-REVIEW',$3::jsonb,true) id`,[
      '11111111-1111-4111-8111-111111111111',saved.rows[0].id,JSON.stringify(marketForm)
    ])).rows[0].id
    await assert.rejects(db.query('select public.equipment_buyback_approve_offer($1,$2,$3,$4::jsonb)',
      [draft.rows[0].id,Number(jsValuation.recommended)/100,'','[]']), /Owner approval required/)
    await db.exec(`create or replace function auth.uid() returns uuid language sql as $$
      select '59d5c160-a49c-4fa4-8661-acc05435241e'::uuid $$;`)
    await db.query('select public.equipment_buyback_review_credit($1,true,null)',[creditId])
    await assert.rejects(db.query('select public.equipment_buyback_preview_offer($1)',
      [marketDraft]),/Valid market and cost evidence/)
    await db.query('select public.equipment_buyback_verify_market($1,$2,$3)',
      [marketDraft,50000,'Synthetic comparable listing reference'])
    assert.equal((await db.query('select public.equipment_buyback_preview_offer($1) valuation',
      [marketDraft])).rows[0].valuation.recommended_cents,sqlValuation.recommended_cents)
    await assert.rejects(db.query('select public.equipment_buyback_preview_offer($1)',[replacementDraft]),
      /Replacement needs cost/)
    await db.query('select public.equipment_buyback_approve_replacement($1,$2,$3)',
      [replacementDraft,'part-0','Owner receipt R-123'])
    assert.equal((await db.query('select public.equipment_buyback_preview_offer($1) valuation',
      [replacementDraft])).rows[0].valuation.rows.length,components.length)
    const offer=await db.query('select public.equipment_buyback_approve_offer($1,$2,$3,$4::jsonb) offer',
      [draft.rows[0].id,Number(jsValuation.recommended)/100,'','[]'])
    assert.equal(offer.rows[0].offer.net_payable,Number(jsValuation.recommended)/100)
    const signedTerms=(await db.query('select public.equipment_buyback_agreement($1) agreement',
      [draft.rows[0].id])).rows[0].agreement
    assert.equal(signedTerms.status,'approved')
    assert.equal(signedTerms.gross,Number(jsValuation.recommended)/100)
    assert.equal((await db.query('select status from public.equipment_buybacks where id=$1', [draft.rows[0].id])).rows[0].status,'approved')
    await db.query('select public.equipment_buyback_reopen_offer($1,$2)',
      [draft.rows[0].id,'Synthetic expired terms correction'])
    assert.equal((await db.query('select status from public.equipment_buybacks where id=$1',
      [draft.rows[0].id])).rows[0].status,'for_approval')
    await db.query('select public.equipment_buyback_approve_offer($1,$2,$3,$4::jsonb)',
      [draft.rows[0].id,Number(jsValuation.recommended)/100,'','[]'])
    const paymentId='55555555-5555-4555-8555-555555555555'
    const paymentArgs=[paymentId,'44444444-4444-4444-8444-444444444444',100,20,10,'2026-02-01','Cash','Synthetic payment']
    const paySql='select public.record_reseller_invoice_payment_v2($1,$2,$3,$4,$5,$6,$7,$8) payment'
    assert.equal((await db.query(paySql,paymentArgs)).rows[0].payment.paid_amount,30)
    assert.equal((await db.query(paySql,paymentArgs)).rows[0].payment.duplicate,true)
    await assert.rejects(db.query(paySql,['66666666-6666-4666-8666-666666666666',...paymentArgs.slice(1)]), /Invoice changed/)
    await assert.rejects(db.query(paySql,['77777777-7777-4777-8777-777777777777',
      paymentArgs[1],100,30,80,'2026-02-01','Cash','Too much']), /exceeds current invoice balance/)
    await assert.rejects(db.query(paySql,['88888888-8888-4888-8888-888888888888',
      paymentArgs[1],100,30,1,'2026-02-01','Equipment Buyback Offset','Forged']), /Invalid invoice payment/)
    await db.exec(`insert into public.delivery_invoices(id,reseller_id,reseller_name,invoice_number,
      total_amount,paid_amount,status,due_date) values
      ('99999999-9999-4999-8999-999999999999','22222222-2222-4222-8222-222222222222',
      'Outlet B','INV-OFFSET',100,0,'unpaid','2026-01-01')`)
    const offsetCase=(await db.query(`select public.equipment_buyback_save_draft(null,$1,$2,
      'rolling_cart','RC-OFFSET',$3::jsonb,true) id`,[
      '11111111-1111-4111-8111-111111111111',saved.rows[0].id,JSON.stringify(form)
    ])).rows[0].id
    const allocation=[{kind:'invoice',id:'99999999-9999-4999-8999-999999999999',
      amount:'100',expectedBalance:'100',priority:'1'}]
    await db.query('select public.equipment_buyback_approve_offer($1,$2,$3,$4::jsonb)',
      [offsetCase,Number(jsValuation.recommended)/100,'',JSON.stringify(allocation)])
    assert.equal((await db.query('select public.equipment_buyback_invoice_reserved($1) reserved',
      [allocation[0].id])).rows[0].reserved,true)
    await assert.rejects(db.query(paySql,['11111111-5555-4555-8555-111111111111',
      allocation[0].id,100,0,1,'2026-02-01','Cash','Competing payment']),
      /reserved by approved buyback/)
    const settleArgs=[offsetCase,'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa',
      'Signed synthetic acceptance','Synthetic turnover','Cash','Synthetic payout receipt']
    const settleSql='select public.equipment_buyback_settle($1,$2,$3,$4,$5,$6) settlement'
    const settlement=(await db.query(settleSql,settleArgs)).rows[0].settlement
    assert.equal(settlement.offset,100)
    assert.equal((await db.query('select public.equipment_buyback_invoice_reserved($1) reserved',
      [allocation[0].id])).rows[0].reserved,false)
    assert.equal(settlement.allocations[0].remaining,0)
    assert.equal((await db.query('select paid_amount,status from public.delivery_invoices where id=$1',
      [allocation[0].id])).rows[0].status,'paid')
    assert.equal((await db.query('select payment_method from public.reseller_payments where invoice_id=$1',
      [allocation[0].id])).rows[0].payment_method,'Equipment Buyback Offset')
    await assert.rejects(db.query(`insert into public.reseller_payments(id,reseller_id,reseller_name,
      invoice_id,amount,payment_date,payment_method) values
      ('eeeeeeee-1111-4111-8111-eeeeeeeeeeee','22222222-2222-4222-8222-222222222222',
      'Outlet B',$1,1,'2026-02-01','Equipment Buyback Offset')`,[allocation[0].id]),
      /only be posted by the atomic settlement/)
    await assert.rejects(db.query(`insert into public.reseller_payments(id,reseller_id,reseller_name,
      invoice_id,amount,payment_date,payment_method) values
      ('eeeeeeee-1111-4111-8111-eeeeeeeeeeee','22222222-2222-4222-8222-222222222222',
      'Outlet B',$1,1,'2026-02-01',' equipment buyback offset ')`,[allocation[0].id]),
      /only be posted by the atomic settlement/)
    await assert.rejects(db.query('update public.delivery_invoices set paid_amount=0 where id=$1',
      [allocation[0].id]),/ledger or status mismatch/)
    assert.equal((await db.query(settleSql,settleArgs)).rows[0].settlement.duplicate,true)
    const receipt=(await db.query('select public.equipment_buyback_receipt($1) receipt',[offsetCase])).rows[0].receipt
    assert.equal(receipt.status,'settled')
    assert.equal(receipt.allocations[0].remaining,0)
    assert.equal(receipt.approvedSnapshot.offset,100)
    await assert.rejects(db.query(settleSql,[offsetCase,'bbbbbbbb-1111-4111-8111-bbbbbbbbbbbb',
      ...settleArgs.slice(2)]), /already settled/)
    const reversalArgs=[offsetCase,'dddddddd-1111-4111-8111-dddddddddddd',
      'Synthetic signed settlement correction',settlement.net_payable,'Cash','RECOVERY-TEST']
    await assert.rejects(db.query('select public.equipment_buyback_reverse($1,$2,$3,$4,$5,$6)',
      [...reversalArgs.slice(0,3),0,...reversalArgs.slice(4)]),/Confirm recovery/)
    const reversed=(await db.query('select public.equipment_buyback_reverse($1,$2,$3,$4,$5,$6) reversal',
      reversalArgs)).rows[0].reversal
    assert.equal(reversed.duplicate,false)
    assert.equal((await db.query('select status,paid_amount from public.delivery_invoices where id=$1',
      [allocation[0].id])).rows[0].status,'unpaid')
    assert.equal(Number((await db.query('select sum(amount) total from public.reseller_payments where invoice_id=$1',
      [allocation[0].id])).rows[0].total),0)
    assert.equal((await db.query('select public.equipment_buyback_reverse($1,$2,$3,$4,$5,$6) reversal',
      reversalArgs)).rows[0].reversal.duplicate,true)
    assert.equal((await db.query('select public.equipment_buyback_receipt($1) receipt',
      [offsetCase])).rows[0].receipt.status,'reversed')
    await db.exec(`insert into public.delivery_invoices(id,reseller_id,reseller_name,invoice_number,
      total_amount,paid_amount,status,due_date) values
      ('aaaaaaaa-2222-4222-8222-aaaaaaaaaaaa','22222222-2222-4222-8222-222222222222',
      'Outlet B','INV-PARTIAL',100,0,'unpaid','2026-01-01');
      insert into public.rolling_cart_loans(id,reseller_id,borrower_type,cart_identifier,balance)
      values ('bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb','22222222-2222-4222-8222-222222222222',
      'reseller','RC-FINANCE',80);
      insert into public.reseller_obligations(id,reseller_id,reseller_name_snapshot,description,
      original_amount,status) values ('cccccccc-2222-4222-8222-cccccccccccc',
      '22222222-2222-4222-8222-222222222222','Outlet B','Verified obligation',30,'open');
      insert into public.equipment_buyback_credits(id,reseller_id,source_reference,amount,reason,
      status,verified_by,verified_at) values ('dddddddd-2222-4222-8222-dddddddddddd',
      '22222222-2222-4222-8222-222222222222','CREDIT-TEST',5,'Synthetic credit',
      'verified','59d5c160-a49c-4fa4-8661-acc05435241e',now());`)
    const partialCase=(await db.query(`select public.equipment_buyback_save_draft(null,$1,$2,
      'rolling_cart','RC-PARTIAL',$3::jsonb,true) id`,[
      '11111111-1111-4111-8111-111111111111',saved.rows[0].id,JSON.stringify(form)
    ])).rows[0].id
    const partialAlloc=[
      {kind:'invoice',id:'aaaaaaaa-2222-4222-8222-aaaaaaaaaaaa',amount:'60',expectedBalance:'100',priority:'2'},
      {kind:'cart_loan',id:'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb',amount:'20',expectedBalance:'80',priority:'1'},
      {kind:'reseller_obligation',id:'cccccccc-2222-4222-8222-cccccccccccc',amount:'10',expectedBalance:'30',priority:'3'}
    ]
    await db.query('select public.equipment_buyback_approve_offer($1,$2,$3,$4::jsonb,$5::uuid[])',
      [partialCase,Number(jsValuation.recommended)/100,'',JSON.stringify(partialAlloc),
        ['dddddddd-2222-4222-8222-dddddddddddd']])
    const partial=(await db.query(settleSql,[partialCase,'eeeeeeee-2222-4222-8222-eeeeeeeeeeee',
      'Signed partial acceptance','Physical turnover','Bank Transfer','Payout test'])).rows[0].settlement
    assert.equal(partial.offset,90)
    assert.equal(partial.net_payable,Number(jsValuation.recommended)/100+5-90)
    const partialInvoice=(await db.query('select paid_amount,status from public.delivery_invoices where id=$1',
      [partialAlloc[0].id])).rows[0]
    assert.equal(Number(partialInvoice.paid_amount),60)
    assert.equal(partialInvoice.status,'partial')
    assert.equal(Number((await db.query('select balance from public.rolling_cart_loans where id=$1',
      [partialAlloc[1].id])).rows[0].balance),60)
    assert.equal((await db.query('select status from public.reseller_obligations where id=$1',
      [partialAlloc[2].id])).rows[0].status,'partial')
    assert.equal((await db.query('select status from public.equipment_buyback_credits where id=$1',
      ['dddddddd-2222-4222-8222-dddddddddddd'])).rows[0].status,'applied')
    assert.equal((await db.query('select status from public.equipment_buyback_resales where buyback_id=$1',
      [partialCase])).rows[0].status,'acquired')
    const expenseSql='select public.equipment_buyback_add_expense($1,$2,$3,$4,$5,$6,$7,$8) id'
    const repairId=(await db.query(expenseSql,[partialCase,'refurbishment','2026-02-02',
      'Synthetic repair',30,'Cash','Fabricator A','REPAIR-TEST'])).rows[0].id
    await db.query(expenseSql,[partialCase,'transportation','2026-02-02',
      'Synthetic transport',10,'Cash','Driver A','TRANSPORT-TEST'])
    await assert.rejects(db.query('select private.cash_handover_expected($1,$2::jsonb,$3::jsonb)',
      ['2026-02-02',JSON.stringify({...handoverRaw,reseller_payments:[]}),'[]']),
      /Review pending buyback cash expenses/)
    await assert.rejects(db.query(expenseSql,[partialCase,'refurbishment','2026-02-02',
      'Duplicate repair',30,'Cash','Fabricator A','REPAIR-TEST']), /unique constraint/)
    let resale=(await db.query('select public.equipment_buyback_resale_summary($1) summary',
      [partialCase])).rows[0].summary
    assert.equal(resale.approved_actual_expenses,0)
    await db.query('select public.equipment_buyback_review_expense($1,true,null)',[repairId])
    resale=(await db.query('select public.equipment_buyback_resale_summary($1) summary',
      [partialCase])).rows[0].summary
    assert.equal(resale.approved_actual_expenses,30)
    assert.equal(resale.target_price,Math.ceil((Number(jsValuation.recommended)/100+30)*125)/100)
    await assert.rejects(db.query('select public.equipment_buyback_set_resale($1,$2,$3,$4,$5)',
      [partialCase,'ready_for_resale',1000,resale.target_price,null]), /pending actual expenses/)
    const transportId=resale.expenses.find(e=>e.kind==='transportation').id
    await db.query('select public.equipment_buyback_review_expense($1,true,null)',[transportId])
    resale=(await db.query('select public.equipment_buyback_set_resale($1,$2,$3,$4,$5) summary',
      [partialCase,'ready_for_resale',1000,Math.ceil((Number(jsValuation.recommended)/100+40)*125)/100,null])).rows[0].summary
    assert.equal(resale.status,'ready_for_resale')
    assert.equal(resale.approved_actual_expenses,40)
    await assert.rejects(db.query('select public.equipment_buyback_record_resale($1,$2,$3,$4,$5,$6,$7)',
      [partialCase,'Test buyer','2026-02-03',1,'Cash','SALE-TEST',null]), /below 20 percent margin target/)
    resale=(await db.query('select public.equipment_buyback_record_resale($1,$2,$3,$4,$5,$6,$7) summary',
      [partialCase,'Test buyer','2026-02-03',resale.target_price,'Cash','SALE-TEST',null])).rows[0].summary
    assert.equal(resale.status,'sold')
    assert.equal(Number(resale.actual_margin)>=0.2,true)
    const cashMovements=(await db.query('select public.equipment_buyback_cash_movements($1) movements',
      ['2026-02-03'])).rows[0].movements
    assert.equal(cashMovements.resales.length,1)
    assert.equal(Number((await db.query('select private.cash_handover_expected($1,$2::jsonb,$3::jsonb) cash',
      ['2026-02-03',JSON.stringify({...handoverRaw,reseller_payments:[]}),'[]'])).rows[0].cash),
      Number(resale.sold_price))
    await assert.rejects(db.query(expenseSql,[partialCase,'refurbishment','2026-02-04',
      'Late repair',5,'Cash','Fabricator B','LATE-TEST']), /expenses are closed/)
    await assert.rejects(db.query('select public.equipment_buyback_reverse($1,$2,$3,$4,$5,$6)',
      [partialCase,'ffffffff-3333-4333-8333-ffffffffffff','Synthetic post-sale correction',
        partial.net_payable,'Bank Transfer','RECOVERY-BLOCKED']),/after expenses or resale activity/)
    const mixedCase=(await db.query(`select public.equipment_buyback_save_draft(null,$1,$2,
      'rolling_cart','RC-MIXED-REVERSE',$3::jsonb,true) id`,[
      '11111111-1111-4111-8111-111111111111',saved.rows[0].id,JSON.stringify(form)
    ])).rows[0].id
    const mixedAlloc=[
      {kind:'invoice',id:partialAlloc[0].id,amount:'5',expectedBalance:'40',priority:'1'},
      {kind:'cart_loan',id:partialAlloc[1].id,amount:'5',expectedBalance:'60',priority:'2'},
      {kind:'reseller_obligation',id:partialAlloc[2].id,amount:'5',expectedBalance:'20',priority:'3'}]
    await db.query('select public.equipment_buyback_approve_offer($1,$2,$3,$4::jsonb,$5::uuid[])',
      [mixedCase,Number(jsValuation.recommended)/100,'',JSON.stringify(mixedAlloc),[creditId]])
    const competing=await Promise.allSettled([
      db.query(settleSql,[mixedCase,'eeeeeeee-3333-4333-8333-eeeeeeeeeeee',
        'Signed mixed correction case','Turnover mixed case','Bank Transfer','Mixed payout']),
      db.query(settleSql,[mixedCase,'dddddddd-3333-4333-8333-dddddddddddd',
        'Signed mixed correction case','Turnover mixed case','Bank Transfer','Mixed payout'])])
    assert.equal(competing.filter(result=>result.status==='fulfilled').length,1)
    assert.equal(competing.filter(result=>result.status==='rejected').length,1)
    const mixedSettlement=competing.find(result=>result.status==='fulfilled').value.rows[0].settlement
    assert.equal((await db.query('select count(*)::int count from public.equipment_buyback_allocations where buyback_id=$1',
      [mixedCase])).rows[0].count,3)
    await db.query('select public.equipment_buyback_reverse($1,$2,$3,$4,$5,$6)',
      [mixedCase,'ffffffff-3333-4333-8333-ffffffffffff',
        'Synthetic mixed settlement correction',mixedSettlement.net_payable,
        'Bank Transfer','Mixed recovery'])
    assert.equal(Number((await db.query('select paid_amount from public.delivery_invoices where id=$1',
      [partialAlloc[0].id])).rows[0].paid_amount),60)
    assert.equal(Number((await db.query('select balance from public.rolling_cart_loans where id=$1',
      [partialAlloc[1].id])).rows[0].balance),60)
    assert.equal((await db.query('select status from public.equipment_buyback_credits where id=$1',
      [creditId])).rows[0].status,'verified')
    assert.equal((await db.query(`select count(*)::int count from public.reseller_obligation_payments
      where obligation_id=$1 and payment_method='Equipment Buyback Offset' and status='void'`,
      [partialAlloc[2].id])).rows[0].count,1)
    await db.exec(`insert into public.delivery_invoices(id,reseller_id,reseller_name,invoice_number,
      total_amount,paid_amount,status) values
      ('aaaaaaaa-3333-4333-8333-aaaaaaaaaaaa','11111111-1111-4111-8111-111111111111',
       'Outlet A','ROLLBACK-A',100,0,'unpaid'),
      ('bbbbbbbb-3333-4333-8333-bbbbbbbbbbbb','22222222-2222-4222-8222-222222222222',
       'Outlet B','ROLLBACK-B',100,0,'unpaid');`)
    const rollbackCase=(await db.query(`select public.equipment_buyback_save_draft(null,$1,$2,
      'rolling_cart','RC-ROLLBACK',$3::jsonb,true) id`,[
      '11111111-1111-4111-8111-111111111111',saved.rows[0].id,JSON.stringify(form)
    ])).rows[0].id
    const rollbackAlloc=[
      {kind:'invoice',id:'aaaaaaaa-3333-4333-8333-aaaaaaaaaaaa',amount:'10',expectedBalance:'100',priority:'1'},
      {kind:'invoice',id:'bbbbbbbb-3333-4333-8333-bbbbbbbbbbbb',amount:'10',expectedBalance:'100',priority:'2'}
    ]
    await db.query('select public.equipment_buyback_approve_offer($1,$2,$3,$4::jsonb)',
      [rollbackCase,Number(jsValuation.recommended)/100,'',JSON.stringify(rollbackAlloc)])
    await db.exec(`insert into public.reseller_disputes(invoice_id,status)
      values ('bbbbbbbb-3333-4333-8333-bbbbbbbbbbbb','pending')`)
    await assert.rejects(db.query(settleSql,[rollbackCase,'cccccccc-3333-4333-8333-cccccccccccc',
      'Signed rollback acceptance','Rollback turnover','Cash','Rollback payout']), /Selected balance changed/)
    assert.equal(Number((await db.query('select paid_amount from public.delivery_invoices where id=$1',
      [rollbackAlloc[0].id])).rows[0].paid_amount),0)
    assert.equal((await db.query(`select count(*)::int count from public.equipment_buyback_allocations
      where buyback_id=$1`,[rollbackCase])).rows[0].count,0)
    assert.equal((await db.query('select status from public.equipment_buybacks where id=$1',
      [rollbackCase])).rows[0].status,'approved')
  } finally { await db.close() }
})
