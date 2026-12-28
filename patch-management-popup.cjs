const fs=require('node:fs');
const p='src/App.jsx';
const s=fs.readFileSync(p,'utf8');
const imp="import ManagementPopup from './ManagementPopup.jsx'\n";
if(s.includes(imp.trim())) process.exit(0);
const anchor=' {/* POS MONITOR */}\n';
if(s.split(anchor).length!==2)throw Error('Management pop-up anchor changed');
const jsx=" {adminAuthProfile?.is_active && adminAuthUser?.id && <ManagementPopup key={adminAuthUser.id+':'+adminAuthProfile.id} client={supabase} adminId={adminAuthProfile.id} />}\n";
fs.writeFileSync(p,imp+s.replace(anchor,jsx+anchor));
