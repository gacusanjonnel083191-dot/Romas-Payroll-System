// Reuses the application's jsPDF dependency, injected by the caller. No API requests.
export function printInspection(JsPDF,model) {
  const doc=new JsPDF({unit:'mm',format:'a4',orientation:'portrait'})
  const margin=14,width=182, bottom=279;let y=0
  const page=()=>{doc.setFillColor(185,28,28);doc.rect(0,0,210,9,'F');doc.setTextColor(185,28,28);doc.setFont('helvetica','bold');doc.setFontSize(17);doc.text("ROMA'S DONUTS",margin,21);doc.setFontSize(12);doc.text(model.title,margin,29);doc.setTextColor(50,50,50);doc.setFont('helvetica','normal');doc.setFontSize(9);doc.text(model.subtitle,margin,35);y=43}
  const ensure=h=>{if(y+h>bottom){doc.addPage();page()}}
  const paragraph=(value)=>{const lines=doc.splitTextToSize(String(value),width);for(const line of lines){ensure(5);doc.text(line,margin,y);y+=5}}
  page();model.header.forEach(([k,v])=>paragraph(`${k}: ${v}`));y+=4;
  const widths=model.columns.length===4?[61,45,38,38]:model.columns.length===3?[70,56,56]:Array(model.columns.length).fill(width/model.columns.length);
  const row=(values,head=false)=>{doc.setFontSize(8);doc.setFont('helvetica',head?'bold':'normal');const cells=values.map((v,i)=>doc.splitTextToSize(String(v),widths[i]-4));let h=Math.max(...cells.map(x=>x.length))*4+4;if(h>bottom-43)throw Error('Inspection cell too long; shorten remarks before printing.');ensure(h);if(head){doc.setFillColor(245,230,230);doc.rect(margin,y-3,width,h,'F')}let x=margin;for(let i=0;i<cells.length;i++){doc.text(cells[i],x+2,y+1);x+=widths[i]}doc.setDrawColor(220,220,220);doc.line(margin,y+h-3,margin+width,y+h-3);y+=h;doc.setFont('helvetica','normal')}
  row(model.columns,true);for(const r of model.rows)row(r);y+=6;doc.setFontSize(9);(model.notes||[]).forEach(paragraph);y+=5;model.footer.forEach(paragraph);
  const pages=doc.getNumberOfPages();for(let i=1;i<=pages;i++){doc.setPage(i);doc.setFontSize(8);doc.setTextColor(100,100,100);doc.text(`${i} / ${pages}`,196,290,{align:'right'})}
  doc.save(`${model.title.toLowerCase().replace(/[^a-z0-9]+/g,'-')}.pdf`)
}
