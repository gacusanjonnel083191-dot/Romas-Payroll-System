// Existing Document Center catalog entries that are currently listed as templates.
// This pilot prepares editable draft records only; it never releases goods or changes stock.
export const productionDocumentCatalog = [
  ['PROD-PLAN','Daily Production Plan','Production'],
  ['PROD-BATCH','Batch Production Record','Production'],
  ['PROD-MIXING','Dough Mixing Log','Production'],
  ['PROD-PROOFING','Proofing Log','Production'],
  ['PROD-FRYING','Frying Log','Production'],
  ['PROD-FILLING','Filling / Topping Log','Production'],
  ['PROD-YIELD','Product Yield Report','Production'],
  ['PROD-VARIANCE','Production Variance Report','Production'],
  ['PROD-RELEASE','Product Release Form','Production'],
  ['PROD-HOLD','Product Hold Form','Production'],
  ['PROD-DISPOSAL','Product Disposal / Wastage Form','Production'],
  ['QA-CLEANING','Daily Cleaning Checklist','Production'],
  ['QA-PREOP','Pre-Operation Sanitation Checklist','Production'],
  ['QA-POSTOP','Post-Operation Cleaning Checklist','Production'],
  ['QA-CHILLER','Chiller / Filling Temperature Log','Production'],
  ['QA-OIL','Oil Quality Monitoring Log','Production'],
  ['QA-PEST','Pest Control Log','Production'],
  ['QA-CALIBRATION','Equipment Calibration Log','Production'],
  ['QA-CAPA','Corrective Action Report','Production'],
  ['QA-COMPLAINT','Customer Complaint Investigation Form','Production'],
  ['QA-RECALL','Product Recall / Mock Recall Form','Production'],
  ['INV-WD','Company Inventory Withdrawal Slip','Inventory'],
  ['INV-PR','Purchase Request Form','Inventory'],
  ['INV-RECEIVING','Receiving Report','Inventory'],
  ['INV-RAW-INSPECT','Raw Material Inspection Form','Inventory'],
  ['INV-STOCK-OUT','Stock-Out / Issuance Slip','Inventory'],
  ['INV-EXPIRED','Expired Item Report','Inventory'],
  ['INV-FEFO','FEFO Monitoring Sheet','Inventory']
].map(([code,title,department])=>({code,title,department}))

const prompts = {
  'PROD-PLAN':['Production date and shift','Product and planned quantity','Outlet demand or order basis','Person responsible'],
  'PROD-BATCH':['Batch number and recipe version','Operator and production times','Ingredients and quantities used','Expected yield, actual yield, rejects'],
  'PROD-MIXING':['Batch and operator','Ingredients and batch size','Mix start and finish times','Dough observations'],
  'PROD-PROOFING':['Batch and operator','Proofing start and finish times','Temperature observation','Product condition'],
  'PROD-FRYING':['Batch and operator','Fryer temperature and timing','Oil condition','Output and defects'],
  'PROD-FILLING':['Product and batch','Filling or topping batch','Quantity completed','Quality observations'],
  'PROD-YIELD':['Product and batch','Expected pieces','Actual good pieces','Rejects and variance'],
  'PROD-VARIANCE':['Product and batch','Expected versus actual quantity','Cause supported by evidence','Corrective action proposed'],
  'PROD-RELEASE':['Product, batch, and quantity','Inspection findings','Release decision proposed','Inspector and evidence'],
  'PROD-HOLD':['Product, batch, and quantity','Reason for hold','Storage and segregation location','Disposition requested'],
  'PROD-DISPOSAL':['Product or material and batch','Quantity for disposal','Reason and evidence','Approving authority requested'],
  'QA-CLEANING':['Area and shift','Cleaning tasks completed','Materials or sanitizer used','Verifier and exceptions'],
  'QA-PREOP':['Area and equipment checked','Sanitation findings','Temperature or readiness readings','Issues and corrective action'],
  'QA-POSTOP':['Area and equipment cleaned','Cleaning verification','Waste handling','Issues and corrective action'],
  'QA-CHILLER':['Equipment and location','Date and reading time','Measured temperature','Action for out-of-range reading'],
  'QA-OIL':['Fryer or oil batch','Observation time','Oil condition or reading','Change or corrective action'],
  'QA-PEST':['Area inspected','Date and findings','Pest-control action','Follow-up and verifier'],
  'QA-CALIBRATION':['Equipment and identifier','Reference standard','As-found and as-left reading','Adjustment and next check'],
  'QA-CAPA':['Problem and evidence','Root cause','Corrective action','Verification and due date'],
  'QA-COMPLAINT':['Complaint reference and product','Facts and traceability','Investigation result','Corrective action'],
  'QA-RECALL':['Affected product and batch','Distribution or traceability evidence','Recall steps proposed','Verification and owner decision'],
  'INV-WD':['Item and quantity','Source location','Recipient or destination','Purpose and handover evidence'],
  'INV-PR':['Requested item and quantity','Business need','Required date','Supplier or price evidence'],
  'INV-RECEIVING':['Supplier and reference','Items and quantities received','Condition and discrepancies','Receiver and evidence'],
  'INV-RAW-INSPECT':['Supplier and lot or batch','Material and quantity','Inspection criteria and findings','Accept or hold recommendation'],
  'INV-STOCK-OUT':['Item and quantity','Source location','Production or outlet destination','Recipient and purpose'],
  'INV-EXPIRED':['Item, lot, and quantity','Expiry date','Storage location','Disposition and evidence'],
  'INV-FEFO':['Item and lot','Expiry dates and quantities','Issue order checked','Exceptions and action']
}

export function productionDocumentPrompts(code) {
  return prompts[code] || []
}
