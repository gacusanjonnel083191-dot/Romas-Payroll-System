import {useCallback,useEffect,useState} from 'react'
import EquipmentBuyback from './EquipmentBuyback.jsx'
import {usefulLives} from './calculator.mjs'
import {documentModel,computePreview} from './formModel.mjs'
import {printInspection} from './printInspection.mjs'
import {jsPDF} from 'jspdf'

const card={background:'#fff',border:'1px solid #e5e5e5',borderRadius:12,padding:16,marginBottom:14}
const field={padding:8,border:'1px solid #ccc',borderRadius:6,width:'100%',boxSizing:'border-box'}
const button={background:'#ca1b1b',color:'#fff',border:0,borderRadius:7,padding:'9px 14px',cursor:'pointer',marginRight:8}
const blankTemplate=type=>Object.entries(usefulLives[type]).map(([name,life],index)=>({
  id:`${type}-${index}`,name,life,cost:'',cost_basis:'actual',evidence:''
}))

export default function EquipmentBuybackWorkspace({supabase,today,userId,inspector}) {
  const [access,setAccess]=useState(null)
  const [workspace,setWorkspace]=useState(null)
  const [loading,setLoading]=useState(true)
  const [error,setError]=useState('')
  const [notice,setNotice]=useState('')
  const [templateType,setTemplateType]=useState('rolling_cart')
  const [templateVersion,setTemplateVersion]=useState('')
  const [sourceReference,setSourceReference]=useState('')
  const [components,setComponents]=useState(()=>blankTemplate('rolling_cart'))
  const [templateDraftId,setTemplateDraftId]=useState(null)
  const [templateBusy,setTemplateBusy]=useState(false)
  const [draftId,setDraftId]=useState(null)
  const [editForm,setEditForm]=useState(null)
  const [editTemplateId,setEditTemplateId]=useState(null)
  const [reviewId,setReviewId]=useState(null)
  const [reviewBalances,setReviewBalances]=useState(null)
  const [reviewValuation,setReviewValuation]=useState(null)
  const [offerAmount,setOfferAmount]=useState('')
  const [offerReason,setOfferReason]=useState('')
  const [allocations,setAllocations]=useState({})
  const [selectedCredits,setSelectedCredits]=useState([])
  const [reviewBusy,setReviewBusy]=useState(false)
  const [settleId,setSettleId]=useState(null)
  const [settleForm,setSettleForm]=useState({acceptance:'',turnover:'',payoutMethod:'',payoutReference:''})
  const [settleRequestId,setSettleRequestId]=useState(()=>crypto.randomUUID())
  const [resaleId,setResaleId]=useState(null)
  const [resale,setResale]=useState(null)
  const [resaleBusy,setResaleBusy]=useState(false)
  const [expense,setExpense]=useState({kind:'refurbishment',date:today,description:'',amount:'',method:'',supplier:'',receipt:''})
  const [resaleForm,setResaleForm]=useState({status:'acquired',market:'',asking:'',reason:'',buyer:'',soldOn:today,price:'',method:'',reference:''})
  const [creditReseller,setCreditReseller]=useState('')
  const [creditBalances,setCreditBalances]=useState(null)
  const [creditForm,setCreditForm]=useState({source:'',amount:'',reason:''})
  const [creditBusy,setCreditBusy]=useState(false)
  const [reversalId,setReversalId]=useState(null)
  const [reversalForm,setReversalForm]=useState({reason:'',method:'',reference:''})
  const [reversalRequestId,setReversalRequestId]=useState(()=>crypto.randomUUID())

  const refresh=useCallback(async()=>{
    setLoading(true);setError('')
    try {
      const auth=await supabase.rpc('equipment_buyback_access')
      if(auth.error)throw auth.error
      if(!auth.data?.can_read)throw Error('Equipment buyback access denied.')
      const data=await supabase.rpc('equipment_buyback_workspace')
      if(data.error)throw data.error
      setAccess(auth.data);setWorkspace(data.data)
    }catch(e){setAccess(null);setWorkspace(null);setError(e.message||'Could not load buyback workspace.')}
    finally{setLoading(false)}
  },[supabase])
  useEffect(()=>{let cancelled=false;queueMicrotask(()=>{if(!cancelled)void refresh()});return()=>{cancelled=true}},[refresh,userId])

  async function loadObligations(resellerId){
    const result=await supabase.rpc('equipment_buyback_obligations',{p_reseller_id:resellerId})
    if(result.error)throw result.error
    return result.data
  }
  async function refreshCredits(id=creditReseller){
    if(!id){setCreditBalances(null);return}
    setCreditBusy(true);setError('')
    try{setCreditBalances(await loadObligations(id))}
    catch(e){setError(e.message||'Could not load credits.')}
    finally{setCreditBusy(false)}
  }
  async function submitCredit(){
    setCreditBusy(true);setError('')
    try{const result=await supabase.rpc('equipment_buyback_submit_credit',{
      p_reseller_id:creditReseller,p_source_reference:creditForm.source,
      p_amount:creditForm.amount,p_reason:creditForm.reason})
      if(result.error)throw result.error
      setCreditForm({source:'',amount:'',reason:''});await refreshCredits()
    }catch(e){setError(e.message||'Credit submission failed.')}
    finally{setCreditBusy(false)}
  }
  async function reviewCredit(id,approve){
    const reason=approve?null:window.prompt('Reason for rejecting this refundable credit')
    if(!approve&&!reason)return
    setCreditBusy(true);setError('')
    try{const result=await supabase.rpc('equipment_buyback_review_credit',{
      p_id:id,p_approve:approve,p_reason:reason})
      if(result.error)throw result.error
      await refreshCredits()
    }catch(e){setError(e.message||'Credit review failed.')}
    finally{setCreditBusy(false)}
  }
  async function reverseBuyback(){
    const record=workspace?.records?.find(row=>row.id===reversalId)
    if(!record)return
    setReviewBusy(true);setError('');setNotice('')
    try{const result=await supabase.rpc('equipment_buyback_reverse',{
      p_id:reversalId,p_request_id:reversalRequestId,p_reason:reversalForm.reason,
      p_recovery_amount:record.approved_snapshot?.netPayable||0,
      p_recovery_method:reversalForm.method,p_recovery_reference:reversalForm.reference})
      if(result.error)throw result.error
      setReversalId(null);setReversalRequestId(crypto.randomUUID())
      setNotice('Buyback reversal posted with compensating ledger entries.');await refresh()
    }catch(e){setError(e.message||'Buyback reversal was blocked.')}
    finally{setReviewBusy(false)}
  }
  async function saveTemplate(approve=false){
    setTemplateBusy(true);setError('');setNotice('')
    try{
      const saved=await supabase.rpc('equipment_buyback_save_template_draft',{
        p_id:templateDraftId,p_type:templateType,p_version:templateVersion.trim(),
        p_components:components,p_source_reference:sourceReference.trim()
      })
      if(saved.error)throw saved.error
      setTemplateDraftId(saved.data)
      if(approve){
        const approved=await supabase.rpc('equipment_buyback_approve_template',{p_id:saved.data})
        if(approved.error)throw approved.error
      }
      setNotice(approve?'Template approved.':'Template draft saved.')
      if(approve){setTemplateDraftId(null);setTemplateVersion('');setSourceReference('');setComponents(blankTemplate(templateType))}
      await refresh()
    }catch(e){setError(e.message||'Template could not be saved.')}
    finally{setTemplateBusy(false)}
  }
  async function saveDraft(form,templateId,submit){
    setError('');setNotice('')
    const result=await supabase.rpc('equipment_buyback_save_draft',{
      p_id:draftId,p_reseller_id:form.resellerId,p_template_id:templateId||null,
      p_equipment_type:form.type,p_identifier:form.identifier,
      p_form_data:{...form,obligations:undefined,credits:undefined,selections:undefined},p_submit:submit
    })
    if(result.error)throw result.error
    setDraftId(result.data)
    setEditForm(form);setEditTemplateId(templateId)
    setNotice(submit?'Inspection submitted for owner approval.':'Inspection draft saved.')
    await refresh()
  }
  const updateComponent=(index,key,value)=>setComponents(rows=>rows.map((row,i)=>i===index?{...row,[key]:value}:row))
  const updateChild=(index,childIndex,key,value)=>setComponents(rows=>rows.map((row,i)=>i===index?{
    ...row,children:row.children.map((child,j)=>j===childIndex?{...child,[key]:value}:child)
  }:row))
  const editTemplate=template=>{
    setTemplateDraftId(template.id);setTemplateType(template.type);setTemplateVersion(template.version)
    setSourceReference(template.source_reference||'');setComponents(template.components)
    setError('');setNotice('Editing template draft.')
  }
  async function review(record){
    setReviewBusy(true);setError('')
    try{
      const [balances,valuationResult]=await Promise.all([
        loadObligations(record.reseller_id),supabase.rpc('equipment_buyback_preview_offer',{p_id:record.id})
      ])
      if(valuationResult.error&&!/Replacement|market and cost evidence/i.test(String(valuationResult.error.message)))throw valuationResult.error
      setReviewId(record.id);setReviewBalances(balances);setReviewValuation(valuationResult.error?null:valuationResult.data)
      setOfferAmount(valuationResult.data?String(Number(valuationResult.data.recommended_cents)/100):'')
      setOfferReason('');setAllocations({});setSelectedCredits([])
    }catch(e){setError(e.message||'Could not refresh balances.')}
    finally{setReviewBusy(false)}
  }
  async function approveOffer(){
    setReviewBusy(true);setError('');setNotice('')
    try{
      const selected=(reviewBalances?.obligations||[]).flatMap((row,index)=>{
        const choice=allocations[row.kind+':'+row.id]
        return choice?.amount?[{kind:row.kind,id:row.id,amount:choice.amount,
          expectedBalance:String(row.balance),priority:String(choice.priority||index+1)}]:[]
      })
      const result=await supabase.rpc('equipment_buyback_approve_offer',{
        p_id:reviewId,p_agreed_amount:offerAmount,p_reason:offerReason,
        p_allocations:selected,p_credit_ids:selectedCredits
      })
      if(result.error)throw result.error
      setNotice(`Offer approved through ${result.data.expires_on}. Financial settlement has not been posted.`)
      setReviewId(null);setReviewBalances(null);await refresh()
    }catch(e){setError(e.message||'Could not approve offer.')}
    finally{setReviewBusy(false)}
  }
  async function reopenOffer(id){
    const reason=window.prompt('Reason to withdraw approved terms and require fresh approval')
    if(!reason)return
    setReviewBusy(true);setError('')
    try{const result=await supabase.rpc('equipment_buyback_reopen_offer',{
      p_id:id,p_reason:reason})
      if(result.error)throw result.error
      setNotice('Prior terms withdrawn. Review the inspection and approve new terms.');await refresh()
    }catch(e){setError(e.message||'Offer could not be reopened.')}
    finally{setReviewBusy(false)}
  }
  async function approveReplacement(componentId){
    const reference=window.prompt('Owner approval and replacement evidence reference')
    if(!reference)return
    setReviewBusy(true);setError('')
    try{const result=await supabase.rpc('equipment_buyback_approve_replacement',{
      p_id:reviewId,p_component_id:componentId,p_reference:reference})
      if(result.error)throw result.error
      const data=await supabase.rpc('equipment_buyback_workspace')
      if(data.error)throw data.error
      setWorkspace(data.data)
      const record=data.data.records.find(row=>row.id===reviewId)
      if(record)await review(record)
    }catch(e){setError(e.message||'Replacement approval failed.')}
    finally{setReviewBusy(false)}
  }
  async function verifyMarket(){
    const record=workspace?.records?.find(row=>row.id===reviewId)
    const market=window.prompt('Owner-verified comparable refurbished market value (PHP)',record?.form_data?.market||'')
    if(market===null)return
    const evidence=window.prompt('Reliable comparable market source and reference')
    if(evidence===null)return
    setReviewBusy(true);setError('')
    try{const result=await supabase.rpc('equipment_buyback_verify_market',{
      p_id:reviewId,p_market:market,p_evidence:evidence})
      if(result.error)throw result.error
      const data=await supabase.rpc('equipment_buyback_workspace')
      if(data.error)throw data.error
      setWorkspace(data.data)
      const updated=data.data.records.find(row=>row.id===reviewId)
      if(updated)await review(updated)
    }catch(e){setError(e.message||'Market review failed.')}
    finally{setReviewBusy(false)}
  }
  async function settle(){
    setReviewBusy(true);setError('');setNotice('')
    try{
      const result=await supabase.rpc('equipment_buyback_settle',{
        p_id:settleId,p_request_id:settleRequestId,
        p_acceptance_reference:settleForm.acceptance,p_turnover_reference:settleForm.turnover,
        p_payout_method:settleForm.payoutMethod,p_payout_reference:settleForm.payoutReference
      })
      if(result.error)throw result.error
      setNotice(`Settlement committed. Noncash offsets PHP ${result.data.offset}; net payout PHP ${result.data.net_payable}. Print the final receipt from the saved record.`)
      setSettleId(null);setSettleRequestId(crypto.randomUUID());await refresh()
    }catch(e){setError(e.message||'Settlement failed; no balances were changed.')}
    finally{setReviewBusy(false)}
  }
  async function printReceipt(record){
    setError('')
    try{
      const result=await supabase.rpc('equipment_buyback_receipt',{p_id:record.id})
      if(result.error)throw result.error
      printInspection(jsPDF,documentModel('receipt',record.form_data,null,result.data))
    }catch(e){setError(e.message||'Final receipt could not be verified.')}
  }
  async function printAgreement(record){
    setError('')
    try{const result=await supabase.rpc('equipment_buyback_agreement',{p_id:record.id})
      if(result.error)throw result.error
      printInspection(jsPDF,documentModel('approvedAgreement',record.form_data,null,result.data))
    }catch(e){setError(e.message||'Owner-approved agreement could not be verified.')}
  }
  function printSavedInspection(record){
    setError('')
    try{const template=workspace.templates.find(row=>row.id===record.template_id)
      if(!template)throw Error('Approved costing template not found.')
      const preview=computePreview(record.form_data,template,{
        allowPendingReplacement:record.status==='for_approval',
        allowMissingMarketEvidence:record.status==='for_approval'})
      printInspection(jsPDF,documentModel('internal',record.form_data,preview))
    }catch(e){setError(e.message||'Saved inspection could not be printed.')}
  }
  async function openResale(id){
    setResaleBusy(true);setError('')
    try{const result=await supabase.rpc('equipment_buyback_resale_summary',{p_id:id})
      if(result.error)throw result.error
      setResaleId(id);setResale(result.data)
      setResaleForm(f=>({...f,status:result.data.status,market:String(result.data.comparable_market_value||''),
        asking:String(result.data.asking_price||result.data.target_price),price:String(result.data.target_price)}))
    }catch(e){setError(e.message||'Could not load resale record.')}
    finally{setResaleBusy(false)}
  }
  async function resaleAction(name,args){
    setResaleBusy(true);setError('');setNotice('')
    try{const result=await supabase.rpc(name,args)
      if(result.error)throw result.error
      setNotice('Resale record saved.');await openResale(resaleId)
    }catch(e){setError(e.message||'Resale update failed.')}
    finally{setResaleBusy(false)}
  }

  if(loading&&!workspace)return <p role="status">Loading Equipment Buyback…</p>
  if(!access?.can_read)return <p role="alert">{error||'Equipment buyback access denied.'}</p>
  return <div>
    {error&&<p role="alert" style={{color:'#a11'}}>{error}</p>}
    {notice&&<p role="status" style={{color:'#176b3a'}}>{notice}</p>}
    <div style={card}><h3>Saved inspections</h3><button style={button} onClick={()=>void refresh()} disabled={loading}>Refresh</button>
      {(workspace?.records||[]).map(record=><p key={record.id}>{record.equipment_identifier} · {record.status}
        <button type="button" onClick={()=>printSavedInspection(record)}>Print saved internal inspection</button>
        {['draft','for_approval'].includes(record.status)&&(record.prepared_by===userId||access.can_approve)&&<button type="button" onClick={()=>{setDraftId(record.id);setEditForm(record.form_data);setEditTemplateId(record.template_id)}}>Edit inspection</button>}
        {access.can_approve&&record.status==='for_approval'&&<button type="button" disabled={reviewBusy} onClick={()=>void review(record)}>Review offer</button>}
        {access.can_approve&&record.status==='approved'&&<button type="button" disabled={reviewBusy} onClick={()=>{setSettleId(record.id);setSettleRequestId(crypto.randomUUID())}}>Review settlement</button>}
        {access.can_approve&&record.status==='approved'&&<button type="button" disabled={reviewBusy} onClick={()=>void reopenOffer(record.id)}>Reopen for fresh approval</button>}
        {['approved','settled'].includes(record.status)&&<button type="button" onClick={()=>void printAgreement(record)}>Print owner-approved terms (draft legal wording)</button>}
        {record.status==='settled'&&<><button type="button" onClick={()=>void printReceipt(record)}>Print final receipt</button>
          <button type="button" onClick={()=>void openResale(record.id)}>Expenses and resale</button>
          {access.can_approve&&<button type="button" onClick={()=>{setReversalId(record.id);setReversalRequestId(crypto.randomUUID())}}>Review correction / reversal</button>}</>}
        {record.status==='reversed'&&<> · Reversed with audit trail <button type="button" onClick={()=>void printReceipt(record)}>Print reversed original receipt</button></>}</p>)}
      {!workspace?.records?.length&&<p>No inspections saved yet.</p>}
    </div>
    {access.can_approve&&reviewId&&<div style={card}><h3>Owner offer approval</h3>
      <p>Review the saved inspection, ownership and financing evidence before approving. Balances shown here were refreshed on opening this review. Approval locks these exact terms for 15 calendar days.</p>
      <pre style={{whiteSpace:'pre-wrap',wordBreak:'break-word',maxHeight:240,overflow:'auto'}}>{JSON.stringify(workspace.records.find(r=>r.id===reviewId)?.form_data,null,2)}</pre>
      {Object.entries(workspace.records.find(r=>r.id===reviewId)?.form_data?.inspection||{}).filter(([,row])=>row.replacement&&!row.replacement.approved).map(([id,row])=><p key={id}>Replacement {id}: {row.replacement.evidence} · {row.replacement.cost} PHP
        <button type="button" disabled={reviewBusy} onClick={()=>void approveReplacement(id)}>Verify and approve replacement</button></p>)}
      {!workspace.records.find(r=>r.id===reviewId)?.form_data?.marketEvidence?.trim()&&<p>Reliable market evidence is missing. <button type="button" disabled={reviewBusy} onClick={()=>void verifyMarket()}>Record owner market review</button></p>}
      {!reviewValuation&&<p role="alert">Approve all evidenced replacement components before the server can calculate this offer.</p>}
      <p>Server recomputed condition-adjusted value: PHP {Number(reviewValuation?.assessed_cents||0)/100} · economic cap: PHP {Number(reviewValuation?.economic_cap_cents||0)/100} · recommended offer: <strong>PHP {Number(reviewValuation?.recommended_cents||0)/100}</strong></p>
      {reviewValuation?.new_equipment_warning&&<p role="alert">Estimated investment reaches at least 75% of equivalent new equipment cost.</p>}
      <label>Agreed gross buyback amount (PHP)<input style={field} inputMode="decimal" value={offerAmount} onChange={e=>setOfferAmount(e.target.value)}/></label>
      <label>Reason if different from recommendation<input style={field} value={offerReason} onChange={e=>setOfferReason(e.target.value)}/></label>
      <h4>Selected obligations and deduction priority</h4>
      {(reviewBalances?.obligations||[]).map((row,index)=>{const key=row.kind+':'+row.id;const choice=allocations[key]||{};return <div key={key} style={{borderBottom:'1px solid #ddd',padding:8}}>
        <strong>{row.label}</strong> · {row.kind} · outstanding PHP {row.balance}
        {(!row.verified||row.disputed)&&<p>Unavailable: reconciliation or dispute review required.</p>}
        <div style={{display:'flex',gap:8}}><label>Deduction<input style={field} inputMode="decimal" disabled={!row.verified||row.disputed} value={choice.amount||''} onChange={e=>setAllocations(a=>({...a,[key]:{...a[key],amount:e.target.value}}))}/></label>
          <label>Priority<input style={field} type="number" min="1" disabled={!row.verified||row.disputed} value={choice.priority||index+1} onChange={e=>setAllocations(a=>({...a,[key]:{...a[key],priority:e.target.value}}))}/></label></div>
      </div>})}
      <h4>Verified refundable credits</h4>
      {(reviewBalances?.credits||[]).map(credit=><label key={credit.id} style={{display:'block'}}><input type="checkbox" checked={selectedCredits.includes(credit.id)} onChange={e=>setSelectedCredits(ids=>e.target.checked?[...ids,credit.id]:ids.filter(id=>id!==credit.id))}/>{credit.source_reference} · PHP {credit.amount}</label>)}
      <button style={button} disabled={reviewBusy||!reviewValuation} onClick={()=>void approveOffer()}>Approve exact offer and selections</button>
      <button type="button" onClick={()=>{setReviewId(null);setReviewBalances(null)}}>Cancel review</button>
    </div>}
    {access.can_approve&&settleId&&<div style={card}><h3>Final settlement confirmation</h3>
      {(()=>{const record=workspace.records.find(r=>r.id===settleId);return <p>Equipment: {record?.equipment_identifier} · offer expires {record?.approval_expires_on}. Gross PHP {record?.approved_snapshot?.gross}; offsets PHP {record?.approved_snapshot?.offset}; net payable PHP {record?.approved_snapshot?.netPayable}.</p>})()}
      <p>Confirm the reseller accepted the exact selected deductions and the equipment was physically turned over. Record an actual payout method and reference when money was released. This action posts all offsets atomically.</p>
      <label>Signed acceptance / agreement reference<input style={field} value={settleForm.acceptance} onChange={e=>setSettleForm(f=>({...f,acceptance:e.target.value}))}/></label>
      <label>Physical turnover reference<input style={field} value={settleForm.turnover} onChange={e=>setSettleForm(f=>({...f,turnover:e.target.value}))}/></label>
      <label>Actual payout method<input style={field} value={settleForm.payoutMethod} onChange={e=>setSettleForm(f=>({...f,payoutMethod:e.target.value}))}/></label>
      <label>Actual payout reference<input style={field} value={settleForm.payoutReference} onChange={e=>setSettleForm(f=>({...f,payoutReference:e.target.value}))}/></label>
      <button style={button} disabled={reviewBusy||!settleForm.acceptance.trim()||!settleForm.turnover.trim()} onClick={()=>void settle()}>Commit owner-approved settlement</button>
      <button type="button" onClick={()=>setSettleId(null)}>Cancel</button>
    </div>}
    {access.can_approve&&reversalId&&<div style={card}><h3>Owner correction and reversal</h3>
      <p>This restores the selected obligations using compensating entries and returns applied credits to verified status. Reversal is blocked after any refurbishment, transportation or resale activity. If money was paid out, first confirm full recovery and enter the actual recovery method and reference.</p>
      <p>Original net payout: PHP {workspace.records.find(row=>row.id===reversalId)?.approved_snapshot?.netPayable||0}</p>
      <label>Detailed correction reason<input style={field} value={reversalForm.reason} onChange={e=>setReversalForm(f=>({...f,reason:e.target.value}))}/></label>
      <label>Actual recovery method<input style={field} value={reversalForm.method} onChange={e=>setReversalForm(f=>({...f,method:e.target.value}))}/></label>
      <label>Recovery reference<input style={field} value={reversalForm.reference} onChange={e=>setReversalForm(f=>({...f,reference:e.target.value}))}/></label>
      <button style={button} disabled={reviewBusy||reversalForm.reason.trim().length<15} onClick={()=>void reverseBuyback()}>Post audited reversal</button>
      <button type="button" onClick={()=>setReversalId(null)}>Cancel</button>
    </div>}
    {resaleId&&resale&&<div style={card}><h3>Actual expenses and resale</h3>
      <button type="button" onClick={()=>void openResale(resaleId)} disabled={resaleBusy}>Refresh</button>
      <p>Gross acquisition PHP {resale.gross_acquisition} · approved actual costs PHP {resale.approved_actual_expenses} · total investment PHP {resale.total_investment} · automatic 20% gross margin target <strong>PHP {resale.target_price}</strong>.</p>
      {resale.market_warning&&<p role="alert">Asking price exceeds the comparable market value.</p>}
      {(resale.expenses||[]).map(row=><p key={row.id}>{row.kind} · PHP {row.amount} · {row.receipt_reference} · {row.status}
        {access.can_approve&&row.status==='pending'&&<><button type="button" disabled={resaleBusy} onClick={()=>void resaleAction('equipment_buyback_review_expense',{p_expense_id:row.id,p_approve:true,p_reason:null})}>Approve actual expense</button>
          <button type="button" disabled={resaleBusy} onClick={()=>{const reason=window.prompt('Reason for rejecting this expense');if(reason)void resaleAction('equipment_buyback_review_expense',{p_expense_id:row.id,p_approve:false,p_reason:reason})}}>Reject</button></>}</p>)}
      {resale.status!=='sold'&&<><h4>Record actual refurbishment or transportation expense</h4>
        <label>Kind<select style={field} value={expense.kind} onChange={e=>setExpense(f=>({...f,kind:e.target.value}))}><option value="refurbishment">Refurbishment</option><option value="transportation">Transportation</option></select></label>
        {[['date','Expense date','date'],['description','Description','text'],['amount','Amount (PHP)','number'],['method','Actual payment method','text'],['supplier','Supplier / payee','text'],['receipt','Receipt or evidence reference','text']].map(([key,label,type])=><label key={key}>{label}<input style={field} type={type} value={expense[key]} onChange={e=>setExpense(f=>({...f,[key]:e.target.value}))}/></label>)}
        <button style={button} disabled={resaleBusy} onClick={()=>void resaleAction('equipment_buyback_add_expense',{p_buyback_id:resaleId,p_kind:expense.kind,p_expense_date:expense.date,p_description:expense.description,p_amount:expense.amount,p_payment_method:expense.method,p_supplier:expense.supplier,p_receipt_reference:expense.receipt})}>Submit expense for owner review</button></>}
      {access.can_approve&&resale.status!=='sold'&&<><h4>Owner resale pricing</h4>
        <label>Stage<select style={field} value={resaleForm.status} onChange={e=>setResaleForm(f=>({...f,status:e.target.value}))}><option value="acquired">Acquired</option><option value="under_refurbishment">Under refurbishment</option><option value="ready_for_resale">Ready for resale</option></select></label>
        {[['market','Comparable market value'],['asking','Asking price']].map(([key,label])=><label key={key}>{label}<input style={field} type="number" min="0" step="0.01" value={resaleForm[key]} onChange={e=>setResaleForm(f=>({...f,[key]:e.target.value}))}/></label>)}
        <label>Reason for a below-target price<input style={field} value={resaleForm.reason} onChange={e=>setResaleForm(f=>({...f,reason:e.target.value}))}/></label>
        <button style={button} disabled={resaleBusy} onClick={()=>void resaleAction('equipment_buyback_set_resale',{p_id:resaleId,p_status:resaleForm.status,p_market:resaleForm.market,p_asking:resaleForm.asking,p_below_target_reason:resaleForm.reason})}>Save resale stage and price</button></>}
      {access.can_approve&&resale.status==='ready_for_resale'&&<><h4>Record completed equipment resale</h4>
        {[['buyer','Buyer','text'],['soldOn','Sale date','date'],['price','Actual sale price (PHP)','number'],['method','Actual payment method','text'],['reference','Payment reference','text']].map(([key,label,type])=><label key={key}>{label}<input style={field} type={type} value={resaleForm[key]} onChange={e=>setResaleForm(f=>({...f,[key]:e.target.value}))}/></label>)}
        <button style={button} disabled={resaleBusy} onClick={()=>void resaleAction('equipment_buyback_record_resale',{p_id:resaleId,p_buyer:resaleForm.buyer,p_sold_on:resaleForm.soldOn,p_price:resaleForm.price,p_payment_method:resaleForm.method,p_payment_reference:resaleForm.reference,p_below_target_reason:resaleForm.reason})}>Record completed resale</button></>}
      {resale.status==='sold'&&<p>Sold for PHP {resale.sold_price}; actual gross profit PHP {resale.actual_gross_profit}; gross margin {Math.round(Number(resale.actual_margin)*10000)/100}%.</p>}
    </div>}
    {draftId&&<button type="button" onClick={()=>{setDraftId(null);setEditForm(null);setEditTemplateId(null)}}>Start new inspection</button>}
    <EquipmentBuyback key={draftId||userId} access={{canRead:access.can_read,canPrepare:access.can_prepare}} today={today} inspector={inspector}
      initialForm={editForm} initialTemplateId={editTemplateId}
      templates={workspace?.templates||[]} resellers={workspace?.resellers||[]}
      loadObligations={loadObligations} onSaveDraft={saveDraft}/>
    <div style={card}><h3>Document refundable credit</h3>
      <p>Use only a separately evidenced overpayment or refundable deposit. The owner verifies the source before it can increase a buyback settlement.</p>
      <label>Reseller outlet<select style={field} value={creditReseller} onChange={e=>{setCreditReseller(e.target.value);void refreshCredits(e.target.value)}}><option value="">Select reseller</option>{(workspace?.resellers||[]).map(row=><option key={row.id} value={row.id}>{row.name}</option>)}</select></label>
      <label>Source reference<input style={field} value={creditForm.source} onChange={e=>setCreditForm(f=>({...f,source:e.target.value}))}/></label>
      <label>Amount (PHP)<input style={field} type="number" min="0" step="0.01" value={creditForm.amount} onChange={e=>setCreditForm(f=>({...f,amount:e.target.value}))}/></label>
      <label>Reason and evidence<input style={field} value={creditForm.reason} onChange={e=>setCreditForm(f=>({...f,reason:e.target.value}))}/></label>
      <button style={button} disabled={creditBusy||!creditReseller} onClick={()=>void submitCredit()}>Submit credit for owner verification</button>
      {(creditBalances?.pending_credits||[]).map(row=><p key={row.id}>{row.source_reference} · PHP {row.amount} · pending owner verification
        {access.can_approve&&<><button type="button" disabled={creditBusy} onClick={()=>void reviewCredit(row.id,true)}>Verify</button>
          <button type="button" disabled={creditBusy} onClick={()=>void reviewCredit(row.id,false)}>Reject</button></>}</p>)}
      {(creditBalances?.credits||[]).map(row=><p key={row.id}>{row.source_reference} · PHP {row.amount} · verified</p>)}
    </div>
    <div style={card}><h3>Fabrication costing templates</h3>
      <p>Enter actual component costs. Use documented fabricator or supplier reference prices where actual subcomponent costs are unavailable. Only the owner can approve a template.</p>
      {(workspace?.templates||[]).map(template=><p key={template.id}>{template.version} · {template.type} · {template.status} {template.status==='draft'&&<button type="button" onClick={()=>editTemplate(template)}>Edit</button>}</p>)}
      {templateDraftId&&<button type="button" onClick={()=>{setTemplateDraftId(null);setTemplateVersion('');setSourceReference('');setComponents(blankTemplate(templateType))}}>Start new template</button>}
      <label>Equipment type<select style={field} value={templateType} onChange={e=>{setTemplateType(e.target.value);setComponents(blankTemplate(e.target.value))}}><option value="rolling_cart">Rolling cart</option><option value="kiosk">Kiosk cabinet</option></select></label>
      <label>Version<input style={field} value={templateVersion} onChange={e=>setTemplateVersion(e.target.value)}/></label>
      <label>Cost source reference<input style={field} value={sourceReference} onChange={e=>setSourceReference(e.target.value)}/></label>
      {components.map((part,index)=><fieldset key={part.id} style={{border:'1px solid #ddd',borderRadius:8,marginTop:10}}><legend>{part.name} · {part.life} months</legend>
        <label>Fabrication cost (PHP)<input style={field} inputMode="decimal" value={part.cost} onChange={e=>updateComponent(index,'cost',e.target.value)}/></label>
        <label>Basis<select style={field} value={part.cost_basis} onChange={e=>updateComponent(index,'cost_basis',e.target.value)}><option value="actual">Actual fabricator cost</option><option value="reference">Documented reference price</option></select></label>
        <label>Evidence / quotation reference<input style={field} value={part.evidence} onChange={e=>updateComponent(index,'evidence',e.target.value)}/></label>
        {(part.children||[]).map((child,childIndex)=><div key={child.id} style={{margin:8,padding:8,background:'#f8f8f8'}}>
          <label>Subcomponent name<input style={field} value={child.name} onChange={e=>updateChild(index,childIndex,'name',e.target.value)}/></label>
          <label>Cost (PHP)<input style={field} inputMode="decimal" value={child.cost} onChange={e=>updateChild(index,childIndex,'cost',e.target.value)}/></label>
          <label>Basis<select style={field} value={child.cost_basis} onChange={e=>updateChild(index,childIndex,'cost_basis',e.target.value)}><option value="actual">Actual</option><option value="reference">Reference</option></select></label>
          <label>Evidence<input style={field} value={child.evidence} onChange={e=>updateChild(index,childIndex,'evidence',e.target.value)}/></label>
          <button type="button" onClick={()=>setComponents(rows=>rows.map((r,i)=>i===index?{...r,children:r.children.filter((_,j)=>j!==childIndex)}:r))}>Remove subcomponent</button>
        </div>)}
        <button type="button" onClick={()=>setComponents(rows=>rows.map((r,i)=>i===index?{...r,children:[...(r.children||[]),{id:crypto.randomUUID(),name:'',cost:'',cost_basis:'reference',evidence:''}]}:r))}>Add subcomponent</button>
      </fieldset>)}
      <div style={{marginTop:12}}><button style={button} disabled={templateBusy} onClick={()=>void saveTemplate(false)}>Save template draft</button>
        {access.can_approve&&<button style={button} disabled={templateBusy} onClick={()=>void saveTemplate(true)}>Save and approve template</button>}</div>
    </div>
  </div>
}
