const fs=require('node:fs')
const p='src/App.jsx'
let s=fs.readFileSync(p,'utf8')
if (s.includes("import ConfidentialHrPdfs,")) process.exit(0)
function once(hay,key,value){
 if(hay.split(key).length!==2) throw Error('Confidential HR PDF app anchor changed')
 return hay.replace(key,value)
}
s="import ConfidentialHrPdfs, { ConfidentialHrPrintNotice } from './ConfidentialHrPdfs.jsx'\n"+s
s=once(s,' {/* POS MONITOR */}\n'," {adminAuthUser?.id && activeTab!=='documents' && <ConfidentialHrPrintNotice key={adminAuthUser.id} client={supabase} userId={adminAuthUser.id} onOpen={()=>{ handleTabClick('documents'); setDocumentCenterView('confidential-hr') }} />}\n"+' {/* POS MONITOR */}\n')
const marker=' {/* Documents Center Sub-Navigation */}';const idx=s.indexOf(marker);if(idx<0)throw Error('Document Center navigation missing')
const a="\n </div>\n\n {documentCenterView==='forms' && ("
s=s.slice(0,idx)+once(s.slice(idx),a,"\n  {adminAuthUser?.id && ['owner','supervisor'].includes(adminRole) && <button type=\"button\" onClick={()=>setDocumentCenterView('confidential-hr')} style={{...btnBlack,width:'auto',padding:'10px 16px',marginTop:0}}>CONFIDENTIAL HR PDFs</button>}\n </div>\n\n {documentCenterView==='confidential-hr' && adminAuthUser?.id && ['owner','supervisor'].includes(adminRole) && <ConfidentialHrPdfs key={adminAuthUser.id} client={supabase} userId={adminAuthUser.id} owner={adminRole==='owner'} />}\n {documentCenterView==='forms' && (")
fs.writeFileSync(p,s)
