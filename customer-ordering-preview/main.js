import {isNewOrderProductAvailable, BITES_PAUSE_MESSAGE} from '../supabase/functions/public-ordering/product-availability.mjs';
import {ORDERING_APP_APK, orderAppDownloadMarkup, orderAppFooterMarkup} from './order-app-download.mjs';
import {calendarMarkup,mountFulfillmentCalendar} from './fulfillment-calendar.mjs';
import {LAST_HOLIDAY_CLOSURE_DATE, HOLIDAY_CLOSURE_NOTICE, CHRISTMAS_CLOSURE_MESSAGE, isClosedFulfillmentDate, isNewYearOrderCutoffReached, NEW_YEAR_ORDER_CUTOFF_MESSAGE} from '../supabase/functions/public-ordering/fulfillment-closure.mjs';
import {PH_TZ, COVERAGE, BRANCH_NAMES, PICKUP_LOCATIONS, DELIVERY_HOURS, phDate, firstFulfillmentDate, isSundayFulfillmentDate, isSundayPreorderTooLate, availableSlots, feeForDistance, haversineKm, cartSubtotal} from './logic.mjs?v=sunday-preorders-4pm-20261117';
import {CHRISTMAS_LOOK_END, christmasLookActive} from './christmas-look.mjs';
import {CHRISTMAS_PARTY_END, christmasPartyActive, christmasPartyPrice, isChristmasPartyItem} from '../supabase/functions/public-ordering/christmas-party-pricing.mjs';
import {PRODUCTS, findProduct, catalogCards} from './catalog.mjs?v=small-box-prices-20261015';
import {LIVE_ORDERING, liveCall, newOrderCredential, normalizeLiveOrder} from './live-client.mjs';
import {customerPaymentReceiptHtml, customerRefundReceiptHtml} from './customer-receipt.mjs';
import {customerRetailInvoiceHtml} from './customer-invoice.mjs';
import {customerOrderAmounts, customerStatusLabel, isConfirmedCustomerOrder} from './customer-order-display.mjs';
import {eventLinkCredential, mountEventPreorders} from './event-preorder-ui.mjs';
import {DELIVERY_MAP_CENTERS as DEMO_CENTERS, mountDeliveryPinMap} from './delivery-pin-map.mjs';
const EVENT_PREORDERS_UI=import.meta.env.VITE_EVENT_PREORDERS_ENABLED==='true';
let eventConfig=null, eventCleanup=null;
let eventCredential=EVENT_PREORDERS_UI?eventLinkCredential(location.hash):null;

const KEY = 'romas-public-ordering-preview-v1';
const DELIVERY_RATE_VERSION = 2;
const APPROVED_DELIVERY_RATE = Object.freeze({minimumFee:80, perKm:10, includedKm:3});
const firstAvailableDate = () => firstFulfillmentDate();
const INITIAL = {
  settings:{...APPROVED_DELIVERY_RATE, deliveryRateVersion:DELIVERY_RATE_VERSION, branches:Object.fromEntries(BRANCH_NAMES.map(name => [name,{lat:DEMO_CENTERS[name][0],lng:DEMO_CENTERS[name][1],enabled:true}]))},
  orders:[{id:'DEMO-1001',sample:true,name:'Sample Customer',phone:'09•• ••• ••••',items:[{id:'double-choco',name:'Double Choco',quantity:6,unitPrice:25,unitLabel:'piece'},{id:'circlet-v2-snow-sprinkles',name:'Snow Sprinkles Circlet',quantity:4,unitPrice:13,unitLabel:'piece'}],type:'pickup',packaging:'box',date:firstAvailableDate(),time:'10:00',branch:'Dagupan City',town:'Dagupan City',subtotal:202,deliveryFee:0,total:202,status:'accepted',address:'',landmark:'',pin:null,distanceKm:null,quoteBasis:'',createdAt:new Date().toISOString(),messages:[{from:'staff',text:'Your sample order is confirmed for the scheduled pickup at 10:00 AM.',at:new Date().toISOString()}]}]
};
function load() {
  try {
    const data = JSON.parse(localStorage.getItem(KEY));
    if (data && Array.isArray(data.orders) && data.settings) {
      if (data.settings.deliveryRateVersion !== DELIVERY_RATE_VERSION) {
        Object.assign(data.settings, APPROVED_DELIVERY_RATE, {deliveryRateVersion:DELIVERY_RATE_VERSION});
      }
      return data;
    }
  } catch { /* Invalid preview data resets to the sample state. */ }
  return structuredClone(INITIAL);
}
let db = LIVE_ORDERING ? {settings:structuredClone(INITIAL.settings),orders:[]} : load();
let livePickupLocations = [];
let liveOrderingEnabled = false;
let liveDeliveryAvailable = false;
let liveDeliveryFeeAtCheckout = false;
let deliveryFeeCheck = null;
let deliveryFeeTimer;
let liveDeliveryCoverage = COVERAGE;
let liveAddressSearchAvailable = false;
let liveConfigError = '';
let liveSubmitting = false;
const ORDER_STATUS_CHECK_MS = 90_000;
const MAX_ORDER_STATUS_CHECKS = 10;
let orderStatusChecks = 0;
let lastOrderStatusCheckAt = 0;
let liveOrderRefreshId = 0;
let turnstileSiteKey = '';
let turnstileWidgetId = null;
let turnstileToken = '';
let turnstileScriptPromise;
let liveReceipts = [];
if(LIVE_ORDERING){
  try{const stored=JSON.parse(localStorage.getItem('romas-customer-order-receipts-v1')||'[]');liveReceipts=Array.isArray(stored)?stored:[];}
  catch{liveReceipts=[];}
}
let page = 'shop';
let staffView = 'orders';
let catalogMode = 'piece';
let searchTerm = '';
let menuCategory = '';
let shopDialog = null;
let dialogOpener = null;
const MENU_CATEGORIES = [
  {label:'Bites',categories:['Bites & pops']},
  {label:'Circlets',categories:['Glaze Circlets']},
  {label:'Rings',categories:['Rings']},
  {label:'Premiums',categories:['Filled','Premium','Giant']},
];
const boxPreviews = {};
let selectedId = db.orders[0]?.id || null;
let cart = {};
let draft = {type:'pickup',packaging:'box',date:firstAvailableDate(),time:'',town:'Dagupan City',branch:'Dagupan City',name:'',phone:'',address:'',addressDetails:'',addressQuery:'',manualAddress:false,landmark:'',notes:'',pin:null,quote:null};
let addressMatches = [];
let addressSearchTimer;
let addressRequestId = 0;
let map;
let error = '';
let toastTimer;
const app = document.getElementById('app');
const money = n => `₱${Number(n || 0).toLocaleString('en-PH',{minimumFractionDigits:2,maximumFractionDigits:2})}`;
const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
const formatDate = value => value ? new Intl.DateTimeFormat('en-PH',{timeZone:PH_TZ,year:'numeric',month:'short',day:'numeric'}).format(new Date(`${value}T12:00:00+08:00`)) : '';
const formatTime = value => value ? new Intl.DateTimeFormat('en-PH',{hour:'numeric',minute:'2-digit',hour12:true,timeZone:PH_TZ}).format(new Date(`2026-01-01T${value}:00+08:00`)) : '';
function save(){ if(!LIVE_ORDERING)localStorage.setItem(KEY,JSON.stringify(db)); }
// Separate from the app render so assistive technology can hear new confirmations.
const orderAnnouncement = document.createElement('div');
orderAnnouncement.className = 'order-announcement';
orderAnnouncement.setAttribute('role','status');
document.body.appendChild(orderAnnouncement);
let orderAnnouncementTimer;
function announceOrderConfirmation(message){
  orderAnnouncement.textContent=message;
  clearTimeout(orderAnnouncementTimer);
  orderAnnouncementTimer=setTimeout(()=>{orderAnnouncement.textContent='';},7000);
}
function notify(message){ document.querySelector('.toast')?.remove(); const el=document.createElement('div');el.className='toast';el.textContent=message;document.body.appendChild(el);clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.remove(),3500); }
function nav(to){ if(to!=='checkout'){clearTimeout(deliveryFeeTimer);deliveryFeeCheck=null;} shopDialog=null;dialogOpener=null; if(to!=='events'&&eventCredential){eventCredential=null;history.replaceState(null,'',location.pathname+location.search);} page=to; error=''; window.scrollTo({top:0,behavior:'smooth'}); render(); if(LIVE_ORDERING&&to==='orders')void refreshLiveOrders({restartWatch:true}); if(LIVE_ORDERING&&to==='checkout')void refreshLiveConfig(); }
function cartCount(){ return Object.values(cart).reduce((a,b)=>a+b,0); }
function subtotal(){ return cartSubtotal(PRODUCTS,cart); }
function currentBranch(){ return db.settings.branches[draft.branch]; }
function suggestedBranch(pin){
  return BRANCH_NAMES.filter(name=>db.settings.branches[name]?.enabled).map(name=>({name,km:haversineKm(pin,db.settings.branches[name])})).sort((a,b)=>a.km-b.km)[0]?.name || '';
}
function quoteTotal(){ return subtotal()+(draft.type==='delivery' ? draft.quote?.fee || 0 : 0); }
function itemRows(items){ return items.map(item=>`<div class="summary-line"><span>${esc(item.name)} × ${item.quantity} ${esc(item.unitLabel||'')}</span><strong>${money(item.quantity*item.unitPrice)}</strong></div>`).join(''); }

function renderHeader(){return `<header class="topbar"><div class="top-inner"><div class="brand"><img src="./assets/logo.png" alt="Roma's Donuts logo"><span>Roma's Donuts</span></div><nav class="nav" aria-label="Ordering navigation"><button data-nav="shop" class="${['shop','checkout','events'].includes(page)?'active':''}">Order Now</button><button data-nav="orders" class="${page==='orders'?'active':''}">My orders</button>${LIVE_ORDERING?`<a href="${ORDERING_APP_APK}" download="Romas-Ordering.apk" class="install-app-button">Download Android app</a>`:`<button data-nav="staff" class="staff ${page==='staff'?'active':''}">Staff dashboard</button>`}</nav></div></header><div class="demo-ribbon">${LIVE_ORDERING?(liveDeliveryAvailable?'PICKUP & DELIVERY REQUESTS · Staff confirms every order':'PICKUP ORDERING · Orders are saved by Roma’s Donuts'):'INTERACTIVE PREVIEW · Menu prices from your uploaded sheets · Orders stay in this browser'}</div>`;}
function productArt(p, picker=true, featured=false){
  const photo=`<img class="clean-product-photo" src="${esc(p.cleanImage+(p.photoView?'#'+p.photoView:''))}" alt="${picker?'':esc(p.name)}" loading="lazy" width="512" height="512">`;
  return picker?`<button type="button" class="product-art clean-product-art photo-picker" data-pick-product="${esc(p.id)}" ${featured?'data-featured-photo':''} aria-label="Choose quantity for ${esc(p.name)}">${photo}</button>`:`<div class="product-art clean-product-art">${photo}</div>`;
}
function quickQuantity(p){
  const qty=cart[p.id]||0;
  return `<div class="quick-qty">${qty?`<button type="button" data-action="dec" data-id="${p.id}" aria-label="Remove one ${esc(p.name)}">−</button><span aria-label="Quantity">${qty}</span>`:''}<button type="button" data-action="add" data-id="${p.id}" aria-label="Add one ${esc(p.name)}" ${qty>=999?'disabled':''}>+</button></div>`;
}
function productCard(p){
  if(p.variants){
    const selected=p.variants.find(variant=>variant.id===boxPreviews[p.id])||p.variants[0];
    const hasSizePhotos=new Set(p.variants.map(variant=>variant.cleanImage)).size>1;
    return `<article class="product-card box-group-card">${productArt(selected)}<div class="product-content"><h3>${esc(p.name)}</h3>${selected.photoDisclosure ? `<p class="hint">${esc(selected.photoDisclosure)}</p>` : ''}<div class="box-options">${p.variants.map(variant=>`<section class="box-option" aria-label="${esc(variant.name)}"><div class="box-option-heading">${hasSizePhotos?`<button type="button" class="box-size-preview" data-box-photo="${variant.id}" data-box-group="${p.id}" aria-pressed="${selected.id===variant.id}" aria-label="View ${esc(variant.name)} box photo">${esc(variant.optionLabel)}</button>`:`<span>${esc(variant.optionLabel)}</span>`}<strong>${money(variant.price)}</strong></div>${quickQuantity(variant)}</section>`).join('')}</div></div></article>`;
  }
  return `<article class="product-card">${productArt(p)}<div class="product-content"><h3>${esc(p.displayName||p.name)}</h3><div class="product-bottom"><span class="price">${priceShort(p.price)}</span>${quickQuantity(p)}</div></div></article>`;
}
const priceShort = n => `₱${Number(n).toLocaleString('en-PH',{maximumFractionDigits:2})}`;
function hasLoosePieces(){return PRODUCTS.some(p=>p.type==='piece'&&cart[p.id]>0);}
function packagingPicker(){return hasLoosePieces()?`<div class="packaging-picker"><strong>Packaging for loose pieces</strong><div class="choice-row"><button type="button" class="choice ${draft.packaging==='box'?'active':''}" data-packaging="box">📦 Box</button><button type="button" class="choice ${draft.packaging==='paper_bag'?'active':''}" data-packaging="paper_bag">🛍 Paper bag</button></div><p class="hint">Prepacked box sets include their box. Box packaging is included with prepacked sets.</p></div>`:'<p class="hint">Box sets already include their box.</p>';}
function cartPanel(){const rows=PRODUCTS.filter(p=>cart[p.id]>0).map(p=>`<div class="cart-row"><span class="name">${esc(p.name)}<br><small>${money(p.price)} / ${esc(p.unitLabel)}</small></span><span class="qty-controls"><button data-action="dec" data-id="${p.id}" aria-label="Remove one ${esc(p.name)}">−</button><strong data-cart-qty="${p.id}">${cart[p.id]}</strong><button data-action="add" data-id="${p.id}" aria-label="Add one ${esc(p.name)}">+</button></span></div>`).join('');return `<aside class="cart-panel"><h3 id="shop-dialog-title">Your order <span class="pill" data-cart-count>${cartCount()} ${cartCount()===1?'item':'items'}</span></h3>${rows||'<div class="empty">Start with something sweet. Your picks will appear here.</div>'}<div class="money-row total"><span>Subtotal</span><span data-subtotal>${money(subtotal())}</span></div>${cartCount()?packagingPicker():''}<p class="hint">${LIVE_ORDERING?(liveDeliveryAvailable?'Pickup and delivery requests. Pay when you receive your confirmed order.':'Pickup orders only. Pay when you receive your order.'):'Delivery fee is calculated at checkout. Pay when you receive your order.'}</p><button class="btn btn-primary wide" data-nav="checkout" ${!cartCount()?'disabled':''}>Continue to checkout →</button></aside>`;}
function featuredOffers(){
  const promo=christmasPartyActive();
  const products=['new-year-donut-box-20','christmas-gift-box-6','christmas-family-box-12','christmas-donut-box-20','assorted-circlets-20','assorted-bites-62'].map(findProduct).filter(p=>p&&isNewOrderProductAvailable(p.id));
  const cards=products.map(p=>{
    const isCirclets=p.id==='assorted-circlets-20';
    const photo=isCirclets?'./assets/products/christmas-circlets-20.png':p.cleanImage;
    return `<article class="product-card featured-card">${productArt({...p,cleanImage:photo},true,true)}<div class="product-content"><h3>${esc(isCirclets?'Glazed Circlets · 20 pcs':p.name)}</h3>${p.photoDisclosure ? `<p class="hint">${esc(p.photoDisclosure)}</p>` : ''}<div class="featured-prices"><strong>${priceShort(p.price)}</strong>${promo&&Number.isFinite(p.regularPrice)&&p.regularPrice>p.price?`<del>${priceShort(p.regularPrice)}</del><span class="holiday-saving">Save ${priceShort(p.regularPrice-p.price)}</span>`:''}</div>${quickQuantity(p)}</div></article>`;
  }).join('');
  return `<section id="holiday-offers" class="featured-offers" aria-labelledby="featured-title"><div class="shop-section-title"><h2 id="featured-title">Featured Offers</h2>${promo?'<span class="featured-deadline">Promo ends Dec. 15, 11:59 p.m. PHT</span>':''}</div><div class="featured-grid">${cards}</div></section>`;
}
function quantityDialog(){
  if(!shopDialog) return '';
  if(shopDialog.kind==='cart')return `<dialog class="shop-dialog" aria-labelledby="shop-dialog-title"><button type="button" class="shop-dialog-close" data-close-shop aria-label="Close cart" autofocus>×</button>${cartPanel()}</dialog>`;
  const p=findProduct(shopDialog.id);
  if(!p || !isNewOrderProductAvailable(p.id)) return '';
  const remaining=999-(cart[p.id]||0);
  return `<dialog class="shop-dialog" aria-labelledby="shop-dialog-title"><section class="product-dialog"><button type="button" class="shop-dialog-close" data-close-shop aria-label="Close quantity picker" autofocus>×</button>${productArt({...p,cleanImage:shopDialog.featured&&p.id==='assorted-circlets-20'?'./assets/products/christmas-circlets-20.png':p.cleanImage},false)}<h2 id="shop-dialog-title">${esc(p.name)}</h2><p>${priceShort(p.price)} / ${esc(p.unitLabel)}</p>${p.photoDisclosure ? `<p class="hint">${esc(p.photoDisclosure)}</p>` : ''}<div class="dialog-qty-row"><label for="pick-qty">Quantity to add</label><div class="quick-qty"><button type="button" data-pick-step="-1" aria-label="Decrease quantity">−</button><input id="pick-qty" inputmode="numeric" type="number" min="1" max="${remaining}" step="1" value="1" ${remaining<1?'disabled':''}><button type="button" data-pick-step="1" aria-label="Increase quantity">+</button></div></div><button type="button" class="btn btn-primary wide" data-pick-commit ${remaining<1?'disabled':''}>Add to Cart <span data-pick-total>${priceShort(p.price)}</span></button></section></dialog>`;
}
let mascotGreetingFinished=false;
function renderShop(){
  const cards=catalogCards(catalogMode,searchTerm);
  const groups=MENU_CATEGORIES.filter(g=>!menuCategory||g.label===menuCategory).map(g=>({
    label:g.label,
    items:cards.filter(p=>g.categories.includes(p.category)).sort((a,b)=>a.price-b.price||a.name.localeCompare(b.name)),
  })).filter(g=>g.items.length);
  const empty='<div class="empty">No matching items. Try another flavor or category.</div>';
  const menu=catalogMode==='box'
    ? `<div class="product-grid compact-boxes">${cards.length?cards.map(productCard).join(''):empty}</div>`
    : groups.map(g=>`<section class="menu-group" aria-label="${g.label}"><h3>${g.label}${g.label==='Circlets'?'<small>₱13 each</small>':''}</h3><div class="product-grid compact-pieces">${g.items.map(productCard).join('')}</div></section>`).join('')||empty;
  const festive=christmasLookActive();
  return `<main class="shell compact-shop">
    ${festive?`<section class="compact-welcome mascot-welcome" aria-labelledby="mascot-welcome-title">
      <div class="mascot-welcome-copy"><span class="mascot-season-label">PASKO SA ROMA’S</span>
        <h1 id="mascot-welcome-title">Make it<br>a donut day!</h1>
        <p>Pang-regalo, pang-party,<br>o para sa sarili.</p>
        <a class="mascot-menu-link" href="#menu">Browse Menu <span aria-hidden="true">↓</span></a>
      </div>
      <div class="mascot-welcome-art" aria-hidden="true">
        <svg class="mascot-holiday-scene" viewBox="0 0 280 270" fill="none" preserveAspectRatio="xMidYMax meet"><path d="M236 25l-30 53h13l-28 43h20l-36 50h121l-35-50h20l-28-43h13z" fill="#ffd58a" opacity=".15"/><path d="M50 109l-19 33h9l-25 38h70l-24-38h8z" fill="#ffbe82" opacity=".14"/><path d="M37 56l3 9 9 3-9 3-3 9-3-9-9-3 9-3zM250 83l2 8 8 2-8 2-2 8-2-8-8-2 8-2zM235 215l3 9 9 3-9 3-3 9-3-9-9-3 9-3z" fill="#ffdf99"/><g fill="#ffe4b2" opacity=".65"><circle cx="103" cy="17" r="1.5"/><circle cx="225" cy="117" r="2"/><circle cx="16" cy="130" r="1.5"/><circle cx="268" cy="177" r="1.4"/><circle cx="82" cy="194" r="1.6"/><circle cx="61" cy="229" r="1.4"/><circle cx="260" cy="38" r="1.6"/></g></svg>
        <img${mascotGreetingFinished?'':' class="mascot-greeting"'} src="${new URL('./assets/romas-holiday-mascot.webp', import.meta.url).href}" alt="" width="336" height="720" fetchpriority="high">
      </div>
    </section>`:'<section class="compact-welcome"><div><h1>Choose your donuts</h1><p>Tap a photo to choose a quantity, or use + to add one.</p></div></section>'}
    ${featuredOffers()}
    <section id="menu" aria-labelledby="menu-title"><div class="shop-section-title"><h2 id="menu-title">Donut menu</h2></div>
     <div class="menu-controls"><input id="menu-search" type="text" inputmode="search" autocomplete="off" placeholder="Search flavors or boxes…" value="${esc(searchTerm)}" aria-label="Search menu">
     <nav class="catalog-tabs compact-tabs" aria-label="Order type"><button type="button" class="${catalogMode==='piece'?'active':''}" data-catalog="piece" aria-pressed="${catalogMode==='piece'}">Per piece</button><button type="button" class="${catalogMode==='box'?'active':''}" data-catalog="box" aria-pressed="${catalogMode==='box'}">Party Boxes</button>${eventConfig?.enabled?'<button type="button" data-nav="events">Event Packages</button>':''}</nav></div>
     ${catalogMode==='piece'?`<div class="category-tabs" role="group" aria-label="Filter donut varieties">${['',...MENU_CATEGORIES.map(g=>g.label)].map(c=>`<button type="button" data-menu-category="${esc(c)}" aria-pressed="${menuCategory===c}">${esc(c||'All')}</button>`).join('')}</div>`:''}
     ${menu}</section>
    <details class="shop-sunday"><summary>Ordering for Sunday?</summary>${sundayContactNotice()}</details>
    ${cartCount()?`<div class="cart-dock"><button type="button" data-open-cart><span><small>${cartCount()} ${cartCount()===1?'item':'items'} · Subtotal</small><strong data-subtotal>${money(subtotal())}</strong></span><strong>View Cart ›</strong></button></div>`:''}
    ${quantityDialog()}
  </main>`;
}
function field(label,name,placeholder='',required=false,type='text',extra=''){return `<div class="field"><label for="${name}">${label}${required?' *':''}</label><input id="${name}" name="${name}" data-field="${name}" type="${type}" placeholder="${placeholder}" value="${esc(draft[name]||'')}" ${required?'required':''} ${extra}></div>`;}
function sundayContactNotice(selected=false, tooLate=false){
  return `<div class="sunday-contact${tooLate?' selected':''}" ${tooLate?'role="status"':''}><strong>${tooLate?'The online deadline for this Sunday has passed.':selected?'Sunday pre-order selected.':'Planning an order for Sunday?'}</strong><p>Sunday pickup and delivery requests close Friday at 4:00 PM Philippine time. ${tooLate?'Message Roma’s Donuts to ask about availability.':'Choose an available Sunday time at checkout. Pickup hours vary by location.'}</p><div class="sunday-contact-links"><a class="btn btn-outline" href="https://m.me/romasdonuts" target="_blank" rel="noopener noreferrer">Message Roma’s Donuts ↗</a><a href="https://www.facebook.com/romasdonuts" target="_blank" rel="noopener noreferrer">Visit our Facebook page</a></div></div>`;
}
function showLiveDeliveryFee(){return LIVE_ORDERING&&liveDeliveryFeeAtCheckout&&draft.type==='delivery';}
function checkedDeliveryFee(){return showLiveDeliveryFee()&&Number.isSafeInteger(draft.quote?.fee)?draft.quote.fee:null;}
function liveDeliveryFeeLabel(){
  return checkedDeliveryFee()!=null ? money(checkedDeliveryFee()) : 'Not calculated';
}
function liveDeliveryTotalLabel(){
  return checkedDeliveryFee()!=null ? money(subtotal()+checkedDeliveryFee()) : '—';
}
function feeCheckMarkup(){
  return `<div class="quote-box" style="margin:0 0 12px"><strong>Delivery fee</strong><br><button type="button" class="btn btn-outline" data-check-delivery-fee ${draft.pin?'':'disabled'}>Check delivery fee</button><p class="hint" data-fee-status role="status">${draft.pin?'':'Select an address or place your pin on the map first.'}</p></div>`;
}
function updateDeliveryFeeDisplay(message=''){
  document.querySelectorAll('[data-delivery-fee-amount]').forEach(el=>{el.textContent=liveDeliveryFeeLabel();});
  document.querySelectorAll('[data-delivery-all-in]').forEach(el=>{el.textContent=liveDeliveryTotalLabel();});
  const check=app.querySelector('[data-check-delivery-fee]');
  if(check)check.disabled=!draft.pin||deliveryFeeCheck?.pin===draft.pin;
  const submit=app.querySelector('#order-form [type="submit"]');
  if(submit&&showLiveDeliveryFee())submit.disabled=liveSubmitting||!liveOrderingEnabled||checkedDeliveryFee()==null;
  const status=app.querySelector('[data-fee-status]');if(status)status.textContent=message;
}
async function checkDeliveryFee(){
  const pin=draft.pin,town=draft.town;
  if(!showLiveDeliveryFee()||!pin||deliveryFeeCheck?.pin===pin)return;
  const check={pin};deliveryFeeCheck=check;draft.quote=null;
  const current=()=>deliveryFeeCheck===check&&draft.pin===pin&&draft.town===town&&showLiveDeliveryFee()&&page==='checkout';
  updateDeliveryFeeDisplay('Calculating the fee from your map pin…');
  let message='';
  try{
    const result=await liveCall('delivery-quote',{municipality:town,latitude:pin.lat,longitude:pin.lng});
    if(!current())return;
    if(!Number.isSafeInteger(result.deliveryFee)||result.deliveryFee<80)throw new Error('The fee is temporarily unavailable.');
    draft.quote={fee:result.deliveryFee,km:result.roadKm};
    message=`Delivery fee: ${liveDeliveryFeeLabel()}. Total: ${liveDeliveryTotalLabel()}.`;
  }catch(failure){if(current())message=failure.message;}
  finally{const visible=current();if(deliveryFeeCheck===check)deliveryFeeCheck=null;if(visible)updateDeliveryFeeDisplay(message);}
}

function deliverySection(){
  if(draft.type!=='delivery') return '';
  const q=draft.quote;
  const addressPicker = LIVE_ORDERING&&liveAddressSearchAvailable
    ? `<div class="field"><label for="address-search">Search and select an address *</label><input id="address-search" data-field="addressQuery" type="search" autocomplete="off" placeholder="Street, barangay, or landmark" value="${esc(draft.addressQuery)}" aria-controls="address-results"><div id="address-results" class="address-results" role="listbox"></div><small class="hint">Choose a result to place the pin, or place the pin yourself. Please check its position on the map.</small></div><div class="field"><label for="address">${draft.manualAddress?'Delivery address':'Selected delivery address'} *</label><input id="address" name="address" ${draft.manualAddress?'data-field="address"':'readonly'} value="${esc(draft.address)}" required placeholder="${draft.manualAddress?'Street, barangay, house/building':'Select an address or place the pin'}"></div>${field('House, unit, or building details','addressDetails','Optional details for the rider')}`
    : field('Full delivery address','address','Street, barangay, house/building',true);
  const manualAddressAction = LIVE_ORDERING&&liveAddressSearchAvailable
    ? `<button type="button" class="btn btn-ghost" data-action="manual-address">${draft.manualAddress?'Use address search instead':'Address missing? Enter it manually'}</button>`
    : '';
  const liveFeeAtAddress = showLiveDeliveryFee();
  return `<div class="panel"><h3>Delivery location</h3><div class="field"><label for="town">City / municipality *</label><select id="town" name="town" data-field="town">${(LIVE_ORDERING?liveDeliveryCoverage:COVERAGE).map(name=>`<option ${draft.town===name?'selected':''}>${name}</option>`).join('')}</select></div>${addressPicker}${liveFeeAtAddress?feeCheckMarkup():''}${manualAddressAction}<p class="hint">Drag the pin or tap the map to mark the exact drop-off point. Staff will verify the address and coverage before accepting.</p><div class="map" id="location-map"><div class="map-fallback">Map loading…<br>Coordinates can also be entered below.</div></div><div class="field-grid">${field('Latitude','lat','16.000000',true,'number','step="any" min="-90" max="90"')}${field('Longitude','lng','120.000000',true,'number','step="any" min="-180" max="180"')}</div><button type="button" class="btn btn-ghost" data-action="locate">◎ Use my current location</button><div style="height:14px"></div>${field('Landmark','landmark','What should the rider look for?',true)}${liveFeeAtAddress?'':`<div class="quote-box">${LIVE_ORDERING?'<strong>Delivery fee calculated after staff selects the dispatch location.</strong><br>Rate: ₱80 for the first 3 road km, plus ₱10 for each additional started km. We will call you with the fee and full total before accepting. You can decline the quote.':`<strong>Suggested branch:</strong> ${esc(draft.branch||'Choose a location')}<br>${q?`<strong>Approx. straight-line distance:</strong> ${q.km.toFixed(1)} km · <strong>Estimated delivery fee:</strong> ${money(q.fee)}<br><small>${esc(q.basis)}. ${money(db.settings.minimumFee)} covers the first ${db.settings.includedKm} km; each additional started km adds ${money(db.settings.perKm)}. Staff must confirm the actual road distance and final fee.</small>`:'Set your pin to see an estimated delivery fee.'}`}</div>`}</div>`;
}
let displayedPromoPrices = new Map();
function renderCheckout(){
  const priceTime=Date.now();
  displayedPromoPrices=new Map(PRODUCTS.filter(p=>isChristmasPartyItem(p.id)).map(p=>[p.id,christmasPartyPrice(p.id,p.regularPrice,priceTime)]));
  if(!cartCount()) return `<main class="shell"><div class="page-head"><h1>Your box is empty</h1><p>Add donuts before checking out.</p></div><button class="btn btn-primary" data-nav="shop">Browse the menu</button></main>`;
  const selectedHours=LIVE_ORDERING&&draft.type==='pickup'?livePickupLocations.find(location=>location.name===draft.branch)?.hours:null;
  const earliestDate=firstAvailableDate();
  if(draft.date<earliestDate&&!isClosedFulfillmentDate(draft.date))draft.date=earliestDate;
  const slots=LIVE_ORDERING?availableSlots(draft.date,new Date(),draft.type==='delivery'?DELIVERY_HOURS:selectedHours||null):availableSlots(draft.date);
  if(!slots.includes(draft.time)) draft.time=slots[0]||'';
  const fulfillment = `<div class="panel"><h3>1. Pickup or delivery</h3><div class="choice-row"><button type="button" class="choice ${draft.type==='pickup'?'active':''}" data-type="pickup">🏬 &nbsp; Pickup<br><small>Collect at a pickup location</small></button><button type="button" class="choice ${draft.type==='delivery'?'active':''}" data-type="delivery" ${LIVE_ORDERING&&!liveDeliveryAvailable?'disabled':''}>🛵 &nbsp; Delivery<br><small>${LIVE_ORDERING?(liveDeliveryAvailable?(liveDeliveryFeeAtCheckout?'See the fee before sending':'Fee confirmed before acceptance'):'Unavailable until routes are verified'):'We bring it to you'}</small></button></div>${liveDeliveryAvailable&&showLiveDeliveryFee()?'<button type="button" class="btn btn-outline wide" style="margin-top:12px" data-action="focus-delivery-address">Enter your exact address to check delivery fee</button>':''}${draft.type==='pickup'?`<div class="field" style="margin-top:17px"><label for="branch">Pickup location</label><select id="branch" data-field="branch" name="branch">${(LIVE_ORDERING?livePickupLocations.map(location=>location.name):PICKUP_LOCATIONS).map(name=>`<option ${draft.branch===name?'selected':''}>${esc(name)}</option>`).join('')}</select><small class="hint">${LIVE_ORDERING?esc(livePickupLocations.find(location=>location.name===draft.branch)?.address||'No verified pickup locations are available yet.'):'Exact branch addresses will appear after Roma’s Donuts configures them.'}</small></div>`:''}</div>`;
  const schedule = `<div class="panel"><h3>2. Date and time</h3><div class="field-grid"><div class="field"><label id="fulfillment-date-label">${draft.type==='delivery'?'Requested delivery':'Pickup'} date *</label>${calendarMarkup({id:'date',label:draft.type==='delivery'?'Requested delivery date':'Pickup date',min:earliestDate,value:draft.date,draftField:true})}</div><div class="field"><label for="time">${draft.type==='delivery'?'Delivery':'Pickup'} time *</label><select id="time" data-field="time" name="time" required>${slots.length?slots.map(time=>`<option value="${time}" ${draft.time===time?'selected':''}>${formatTime(time)}</option>`).join(''):isClosedFulfillmentDate(draft.date)?'<option value="">Closed — choose another date</option>':isSundayPreorderTooLate(draft.date)?'<option value="">Sunday pre-order deadline passed — choose another date</option>':'<option value="">No available times — choose another date</option>'}</select></div></div>${phDate()<=LAST_HOLIDAY_CLOSURE_DATE?`<p class="hint" role="status">${HOLIDAY_CLOSURE_NOTICE}</p>`:''}${phDate()==='2026-12-30'?'<p class="hint" role="status"><strong>December 31 orders close today at 3:00 PM Philippine time.</strong></p>':''}<p class="hint">Order at least one day ahead. Other next-day requests close at 5:00 PM Philippine time; after 5:00 PM, choose the following day or later. For Sunday pickup or delivery, place your order by Friday at 4:00 PM Philippine time. ${LIVE_ORDERING?(draft.type==='delivery'?'Requested delivery time is subject to staff confirmation.':`Pickup hours: ${esc(selectedHours?.label||'unavailable')}.`):'Preview pickup hours are 8:00 AM–5:00 PM.'}</p>${sundayContactNotice(isSundayFulfillmentDate(draft.date),isSundayPreorderTooLate(draft.date))}</div>`;
  const packaging = `<div class="panel"><h3>3. Packaging</h3>${packagingPicker()}</div>`;
  const details = `<div class="panel"><h3>4. Your details</h3><div class="field-grid">${field('Full name','name','Your name',true)}${field(LIVE_ORDERING?'Mobile number we can call':'Mobile number','phone','09XXXXXXXXX',true,'tel')}</div><div class="field"><label for="notes">Notes for the team</label><textarea id="notes" name="notes" data-field="notes" placeholder="Any helpful details?">${esc(draft.notes)}</textarea></div><p class="hint">Payment is due when you receive your order. ${LIVE_ORDERING?'Roma’s team will call this number to confirm your request before accepting it.':'The team will confirm availability and your requested time.'}</p></div>`;
  const summary = PRODUCTS.filter(p=>cart[p.id]>0).map(p=>`<div class="summary-line"><span>${esc(p.name)} × ${cart[p.id]} ${esc(p.unitLabel)}</span><strong>${money((displayedPromoPrices.get(p.id)??p.price)*cart[p.id])}</strong></div>`).join('');
  return `<main class="shell"><button class="back" data-nav="shop">← Back to menu</button><div class="page-head"><h1>Make it your moment</h1><p>Choose how and when to enjoy your donuts.</p></div><div class="checkout-layout"><div><form id="order-form">${fulfillment}${schedule}${deliverySection()}${packaging}${details}${LIVE_ORDERING&&turnstileSiteKey?'<div class="panel"><h3>Security check</h3><div id="order-turnstile"></div><p class="hint">This quick check helps protect Roma’s from fake requests.</p></div>':''}${liveConfigError?`<div class="error" role="alert">${esc(liveConfigError)}</div>`:''}${error?`<div class="error" role="alert">${esc(error)}</div>`:''}${showLiveDeliveryFee()?`<div class="panel" aria-label="Delivery total before sending"><div class="money-row"><span>Delivery fee</span><strong data-delivery-fee-amount>${liveDeliveryFeeLabel()}</strong></div><div class="money-row total"><span>Total with delivery</span><span data-delivery-all-in>${liveDeliveryTotalLabel()}</span></div></div>`:''}<button class="btn btn-primary wide" type="submit" ${LIVE_ORDERING&&(liveSubmitting||!liveOrderingEnabled||!livePickupLocations.length||(showLiveDeliveryFee()&&checkedDeliveryFee()==null))?'disabled':''}>${liveSubmitting?'Sending…':'Send order request →'}</button></form></div><aside class="cart-panel"><h3>Order summary</h3>${summary}<div class="money-row"><span>Subtotal</span><strong>${money(subtotal())}</strong></div><div class="money-row"><span>Packaging</span><strong>${hasLoosePieces()?draft.packaging==='box'?'Box':'Paper bag':'Box sets'}</strong></div><div class="money-row"><span>${draft.type==='delivery'?'Delivery fee':'Delivery fee'}</span><strong ${showLiveDeliveryFee()?'data-delivery-fee-amount':''}>${draft.type==='pickup'?money(0):showLiveDeliveryFee()?liveDeliveryFeeLabel():LIVE_ORDERING?'Staff to confirm':draft.quote?money(draft.quote.fee):'Set pin'}</strong></div><div class="money-row total"><span>${showLiveDeliveryFee()?'Total with delivery':draft.type==='delivery'&&LIVE_ORDERING?'Total after quote':draft.type==='delivery'?'Estimated total':LIVE_ORDERING?'Order total':'Preview total'}</span><span ${showLiveDeliveryFee()?'data-delivery-all-in':''}>${showLiveDeliveryFee()?liveDeliveryTotalLabel():draft.type==='delivery'&&(LIVE_ORDERING||!draft.quote)?'—':money(quoteTotal())}</span></div><p class="hint">${LIVE_ORDERING?(showLiveDeliveryFee()?'The fee uses the driving route to your pin. Staff will confirm availability before accepting your order.':draft.type==='delivery'?'This is a delivery request. Staff will confirm service area, road distance, fee, and requested time with you before accepting.':'Pickup availability and prices are checked again when you submit. Staff will confirm your order.'):`The current preview rate is ${money(db.settings.minimumFee)} for the first ${db.settings.includedKm} km plus ${money(db.settings.perKm)} per additional started km. The displayed fee uses approximate branch pins and straight-line distance; staff must confirm the road route and final charge. This preview does not create a live order.`}</p></aside></div></main>`;
}
function orderTile(order){return `<button class="order-tile ${selectedId===order.id?'active':''}" data-select="${esc(order.id)}"><strong>${esc(order.orderCode||order.id)} ${order.sample?'<span class="pill">SAMPLE</span>':''}</strong><small>${formatDate(order.date)} · ${formatTime(order.time)} · ${esc(order.type)}</small><br><span class="status ${order.status}">${esc(customerStatusLabel(order.status))}</span></button>`;}
function chatBox(order,from){return `<div class="chat"><div class="chat-messages">${order.messages.length?order.messages.map(m=>`<div class="bubble ${m.from===from?'me':''}"><strong>${m.from==='staff'?'Roma’s team':'Customer'}</strong><div>${esc(m.text)}</div><small>${new Intl.DateTimeFormat('en-PH',{timeZone:PH_TZ,hour:'numeric',minute:'2-digit',month:'short',day:'numeric'}).format(new Date(m.at))}</small></div>`).join(''):'<div class="hint">Start a conversation about this order.</div>'}</div><form class="chat-form" data-chat="${esc(order.id)}" data-from="${from}"><input name="message" maxlength="500" placeholder="Write a message about this order…" required aria-label="Chat message"><button class="btn btn-primary" type="submit">Send</button></form></div>`;}
function orderDetail(order,from){
  const loosePieces=order.items.some(item=>item.unitLabel==='piece');
  const amounts=customerOrderAmounts(order,money);
  const closed=['cancelled','declined'].includes(order.status);
  return `<div class="panel"><div class="detail-top"><div><h2>Order ${esc(order.orderCode||order.id)}</h2><p class="hint">${esc(order.name)} · ${esc(order.phone)}</p></div><span class="status ${order.status}">${esc(customerStatusLabel(order.status))}</span></div>
    <div class="summary-line"><span>${order.type==='delivery'&&LIVE_ORDERING?'Requested time':'When'}</span><strong>${formatDate(order.date)}, ${formatTime(order.time)}</strong></div>
    <div class="summary-line"><span>Fulfillment</span><strong>${esc(order.type)}${order.branch?` · ${esc(order.branch)}`:''}</strong></div>
    <div class="summary-line"><span>Packaging</span><strong>${loosePieces?order.packaging==='paper_bag'?'Paper bag for loose pieces':'Box for loose pieces':'Prepacked box sets'}</strong></div>
    ${order.type==='delivery'?`<div class="summary-line"><span>Location</span><strong>${esc(order.address)}, ${esc(order.town)}</strong></div><div class="summary-line"><span>Landmark</span><strong>${esc(order.landmark)}</strong></div>${order.pin?`<p><a target="_blank" rel="noopener noreferrer" href="https://www.openstreetmap.org/?mlat=${order.pin.lat}&mlon=${order.pin.lng}#map=16/${order.pin.lat}/${order.pin.lng}">Open delivery pin ↗</a></p>`:''}`:''}
    <h3 style="margin-top:24px">Items</h3>${itemRows(order.items)}
    <div class="money-row"><span>Delivery fee</span><strong>${esc(amounts.fee)}</strong></div>
    <div class="money-row total"><span>${esc(amounts.totalLabel)}</span><strong>${esc(amounts.total)}</strong></div>
    ${amounts.note?`<p class="hint">${esc(amounts.note)}</p>`:order.type==='delivery'&&!closed?'<p class="hint">The requested time, address, and road-distance fee must be confirmed by staff and agreed with you by phone before acceptance.</p>':''}
    <h3 style="margin-top:24px">Order chat</h3>${chatBox(order,from)}
    ${from==='customer'?`<p class="footnote">${LIVE_ORDERING?'Keep your order access link private. Anyone with it can view this order.':'Preview only: all orders and messages are stored in this browser. Customer identity verification is required before public launch.'}</p>`:''}</div>`;
}
let cartRevision=null;
let cartRevisionBusy=false;
function renderCustomerCart(order){
  const edit=order.cartEdit;
  if (!LIVE_ORDERING || !edit) return '';
  const mode=edit.mode;
  const editing=cartRevision?.id===order.id;
  if (mode==='pending') return '<div class="receipt-action"><strong>Revised cart waiting for staff review</strong><p>Your original order is still confirmed as shown below.</p></div>';
  const previous=edit.revision?.state==='declined' ? '<p class="hint">Your previous revised cart was not approved. Your order was not changed.</p>' : '';
  if (!['direct','staff_review'].includes(mode)) return previous + (mode==='cutoff_passed' ? '<p class="hint">The order edit cutoff has passed.</p>' : '');
  if (!editing) return previous + `<button type="button" class="btn" data-edit-cart="${esc(order.id)}">Edit order items</button>`;
  const products=new Map(PRODUCTS.map(p=>[p.id,p.name]));
  for (const item of order.items) products.set(item.id,item.name);
  const rows=[...products].map(([id,name])=>`<label class="cart-row"><span class="name">${esc(name)}</span><input aria-label="${esc(name)} quantity" name="qty:${esc(id)}" type="number" min="0" max="999" step="1" value="${esc(cartRevision.quantities[id] || 0)}" ${cartRevisionBusy?'disabled':''}></label>`).join('');
  const quote=cartRevision.quote;
  return `<form class="receipt-action" data-order-cart-revision><h3>Edit order items</h3>
  <p class="hint">Set a quantity to 0 to remove it. Your delivery date, address and fee stay the same.</p>
  ${mode==='staff_review'?'<p>Roma’s team must approve this change. No payment is collected or refunded here.</p>':''}
  <div style="max-height:280px;overflow:auto">${rows}</div>
  ${cartRevision.error?`<p role="alert">${esc(cartRevision.error)}</p>`:''}
  ${quote?`<p>Subtotal: ${money(quote.subtotal)} · Delivery: ${money(quote.deliveryFee)} · <strong>New total: ${money(quote.total)}</strong></p>`:''}
  <button type="submit" class="btn btn-primary" ${cartRevisionBusy?'disabled':''}>${cartRevisionBusy?'Please wait…':quote?(mode==='staff_review'?'Send for staff review':'Save changes'):'Review new total'}</button>
  <button type="button" class="btn" data-cancel-cart-revision ${cartRevisionBusy?'disabled':''}>Cancel</button></form>`;
}
async function submitCustomerCartRevision(form){
  if (!cartRevision || cartRevisionBusy) return;
  const revision=cartRevision;
  const order=db.orders.find(o=>o.id===revision.id);
  const receipt=liveReceipts.find(o=>o.orderCode===order?.orderCode);
  if (!order || !receipt) return;
  const items=[...new FormData(form)].filter(([key,value])=>key.startsWith('qty:')&&Number(value)>0)
    .map(([key,value])=>({id:key.slice(4),quantity:Number(value)}));
  const inputKey=JSON.stringify(items);
  const quote=revision.quote?.inputKey===inputKey ? revision.quote : null;
  revision.error='';
  cartRevisionBusy=true;render();
  try{
    const payload={...receipt,version:revision.version,items};
    if (!quote){
      revision.quote=null;
      revision.quote={...await liveCall('customer-cart-quote',payload),inputKey};
    }else{
      const result=await liveCall('customer-cart-save',{...payload,expectedSubtotal:quote.subtotal,expectedMode:quote.mode});
      cartRevision=null;
      await refreshLiveOrders();
      notify(result.state==='pending'?'Revised cart sent for staff review':'Your order was updated');
    }
  }catch(e){revision.error=e.message;revision.quote=null;}
  finally{cartRevisionBusy=false;render();}
}
app.addEventListener('click',event=>{
  const button=event.target.closest('[data-edit-cart],[data-cancel-cart-revision]');
  if (!button || cartRevisionBusy) return;
  if (button.hasAttribute('data-cancel-cart-revision')) {cartRevision=null;render();return;}
  const o=db.orders.find(x=>x.id===button.dataset.editCart);
  if (o && ['direct','staff_review'].includes(o.cartEdit?.mode)){
    cartRevision={id:o.id,version:o.cartEdit.version,quantities:Object.fromEntries(o.items.map(i=>[i.id,i.quantity])),quote:null,error:''};
    render();
  }
});
app.addEventListener('input',event=>{
  const input=event.target;
  if (!cartRevision || !input.name?.startsWith('qty:') || !input.closest('[data-order-cart-revision]')) return;
  cartRevision.quantities[input.name.slice(4)]=input.value;
  if(cartRevision.quote){
    cartRevision.quote=null;
    const button=input.form?.querySelector('[type="submit"]');
    if(button)button.textContent='Review new total';
  }
});
app.addEventListener('submit',event=>{
  if(!event.target.matches('[data-order-cart-revision]'))return;
  event.preventDefault();
  void submitCustomerCartRevision(event.target);
});
function customerOrderDetail(order){
  const invoice=LIVE_ORDERING && order.retailInvoice?.status==='active'
    ? `<div class="receipt-action"><strong>Retail order invoice ${esc(order.retailInvoice.invoice_number)}</strong><p class="hint">Your confirmed items, retail prices, delivery fee, and fulfillment details are recorded here. Your payment receipt is separate.</p><button class="btn btn-primary" data-print-invoice="${esc(order.id)}">Print retail order invoice</button></div>`
    : '';
  const payment=LIVE_ORDERING ? order.paymentStatus==='refunded'
    ? order.receipt?.refund?.id && order.refundedAt
      ? `<div class="receipt-action"><strong>Full refund recorded</strong><p class="hint">Recorded ${esc(new Intl.DateTimeFormat('en-PH',{timeZone:PH_TZ,dateStyle:'medium',timeStyle:'short'}).format(new Date(order.refundedAt)))} via ${esc(order.receipt.refund.paymentMethod)}. The original payment and reversal are kept separately.</p><button class="btn btn-primary" data-print-receipt="${esc(order.id)}">Print refund confirmation</button></div>`
      : '<div class="receipt-action"><strong>Refund confirmation unavailable</strong><p class="hint">Please ask Roma’s team to review the refund record.</p></div>'
    : order.paymentStatus==='paid'
    ? order.receipt?.saleId && order.paidAt
      ? `<div class="receipt-action"><strong>Payment received</strong><p class="hint">Recorded ${esc(new Intl.DateTimeFormat('en-PH',{timeZone:PH_TZ,dateStyle:'medium',timeStyle:'short'}).format(new Date(order.paidAt)))} via ${esc(order.receipt.paymentMethod)}.</p><button class="btn btn-primary" data-print-receipt="${esc(order.id)}">Print customer payment receipt</button></div>`
      : '<div class="receipt-action"><strong>Receipt unavailable</strong><p class="hint">The payment record needs staff review before a receipt can be printed.</p></div>'
    : ['cancelled','declined'].includes(order.status)
      ? '<div class="receipt-action"><strong>No payment due</strong><p class="hint">This request is closed and no payment was recorded.</p></div>'
      : '<div class="receipt-action"><strong>Payment after confirmation</strong><p class="hint">Roma’s team will confirm your order. A payment receipt becomes available after full payment is recorded.</p></div>' : '';
  const confirmation=LIVE_ORDERING
    ? isConfirmedCustomerOrder(order.status)
      ? '<aside class="order-confirmation"><strong>Your order is confirmed!</strong><div>Roma’s Donuts accepted your order. See your schedule and payment status below.</div></aside>'
      : order.status==='pending_confirmation'
        ? '<aside class="order-confirmation pending"><strong>Waiting for confirmation</strong><div>Check My Orders on this browser for updates. No text message is sent.</div></aside>'
        : ''
    : '';
  return confirmation + orderDetail(order,'customer')
    .replace('<h3 style="margin-top:24px">Order chat</h3>', `${invoice}${payment}${renderCustomerCart(order)}<h3 style="margin-top:24px">Order chat</h3>`);
}
function renderOrders(){const orders=[...db.orders].reverse();const selected=db.orders.find(o=>o.id===selectedId)||orders[0];return `<main class="shell"><div class="page-head"><h1>My orders</h1><p>Follow your request and talk with Roma's team.</p>${LIVE_ORDERING&&liveReceipts.length?'<button class="btn" data-refresh-order-status>Check order status</button>':''}</div>${orderAppDownloadMarkup({liveOrdering:LIVE_ORDERING,hasSavedOrder:liveReceipts.length>0})}<div class="order-grid"><div class="order-list">${orders.length?orders.map(orderTile).join(''):'<div class="empty">No orders yet. Your first sweet moment is waiting.</div>'}<button class="btn btn-primary" data-nav="shop">+ Start a new order</button></div>${selected?`<div class="customer-order-column">${customerOrderDetail(selected)}</div>`:''}</div>${orderAppFooterMarkup({liveOrdering:LIVE_ORDERING,hasSavedOrder:liveReceipts.length>0})}</main>`;}
function renderStaff(){const counts={pending:db.orders.filter(o=>o.status==='pending_confirmation').length,scheduled:db.orders.filter(o=>['accepted','preparing'].includes(o.status)).length,activeChat:db.orders.filter(o=>o.messages.at(-1)?.from==='customer').length,today:db.orders.filter(o=>o.date===phDate()).length};const selected=db.orders.find(o=>o.id===selectedId)||db.orders.at(-1);return `<main class="shell"><div class="page-head"><span class="pill">STAFF PREVIEW</span><h1>Order command center</h1><p>Review requests, manage preparation and reply to customers. This dashboard is a browser-only demo.</p></div><div class="metric-grid"><div class="metric"><strong>${counts.pending}</strong><span>Need confirmation</span></div><div class="metric"><strong>${counts.scheduled}</strong><span>Accepted / preparing</span></div><div class="metric"><strong>${counts.today}</strong><span>Scheduled today</span></div><div class="metric"><strong>${counts.activeChat}</strong><span>Customer replies to review</span></div></div><div class="staff-layout"><div class="staff-sidebar"><button data-staff="orders" class="${staffView==='orders'?'active':''}">▤ &nbsp; Order queue</button><button data-staff="selected" class="${staffView==='selected'?'active':''}">◉ &nbsp; Selected order</button><button data-staff="settings" class="${staffView==='settings'?'active':''}">⚙ &nbsp; Delivery settings</button><div class="quote-box">Live integration will place accepted customer orders into production planning and completed paid orders into sales once. It is not connected in this preview.</div></div><div>${staffView==='orders'?`<div class="panel"><h3>Customer requests</h3><div class="table-wrap"><table class="orders-table"><thead><tr><th>Order</th><th>Customer</th><th>Date & time</th><th>Branch</th><th>Total</th><th>Status</th><th></th></tr></thead><tbody>${[...db.orders].reverse().map(o=>`<tr><td><strong>${esc(o.id)}</strong>${o.sample?'<br><small>Sample</small>':''}</td><td>${esc(o.name)}</td><td>${formatDate(o.date)}<br>${formatTime(o.time)}</td><td>${esc(o.branch)}</td><td>${money(o.total)}</td><td><span class="status ${o.status}">${esc(o.status.replaceAll('_',' '))}</span></td><td><button data-open-staff="${esc(o.id)}">Open →</button></td></tr>`).join('')}</tbody></table></div></div>`:staffView==='settings'?settingsPanel():selected?`<div class="panel"><div class="field"><label for="status-update">Update status</label><select id="status-update" data-status="${esc(selected.id)}">${['pending_confirmation','accepted','preparing','ready','out_for_delivery','completed','declined','cancelled'].map(s=>`<option value="${s}" ${selected.status===s?'selected':''}>${s.replaceAll('_',' ')}</option>`).join('')}</select></div><p class="hint">Status changes in this preview are stored only in your browser.</p></div>${orderDetail(selected,'staff')}`:'<div class="empty">Choose an order.</div>'}</div></div></main>`;}
function settingsPanel(){const s=db.settings;return `<div class="panel"><h3>Delivery fee preview</h3><p class="hint">The default approved rate is ₱80 for the first 3 km plus ₱10 per additional started km. The values below can be adjusted for this local preview. Exact branch pins and road routing are still needed before live use.</p><form id="settings-form"><div class="field-grid"><div class="field"><label>Minimum fee (₱)</label><input type="number" name="minimumFee" min="0" step="0.01" value="${s.minimumFee}" required></div><div class="field"><label>Additional per started km (₱)</label><input type="number" name="perKm" min="0" step="0.01" value="${s.perKm}" required></div><div class="field"><label>Included kilometers</label><input type="number" name="includedKm" min="0" step="0.1" value="${s.includedKm}" required></div></div><h3>Branch pins</h3><p class="hint">Current positions are approximate municipality centers, not real shop coordinates.</p>${BRANCH_NAMES.map(name=>`<div class="settings-branch"><strong>${name}</strong><input type="number" step="any" name="lat:${name}" aria-label="${name} latitude" value="${s.branches[name].lat}"><input type="number" step="any" name="lng:${name}" aria-label="${name} longitude" value="${s.branches[name].lng}"></div>`).join('')}<button class="btn btn-primary" type="submit">Save preview settings</button></form></div>`;}
function loadTurnstile(){
  if(turnstileScriptPromise)return turnstileScriptPromise;
  if(window.turnstile)return Promise.resolve(window.turnstile);
  if(!turnstileScriptPromise)turnstileScriptPromise=new Promise((resolve,reject)=>{
    const script=document.createElement('script');
    script.src='https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    script.async=true;
    script.onload=()=>window.turnstile
      ? resolve(window.turnstile)
      : reject(new Error('Security check could not initialize.'));
    script.onerror=()=>reject(new Error('Security check could not load. Please refresh and try again.'));
    document.head.appendChild(script);
  });
  return turnstileScriptPromise;
}
async function mountTurnstile(){
  const container=document.getElementById('order-turnstile');
  if(!container||!turnstileSiteKey)return;
  try{
    const turnstile=await loadTurnstile();
    if(!container.isConnected||page!=='checkout')return;
    turnstileWidgetId=turnstile.render(container,{
      sitekey:turnstileSiteKey,action:'customer_order',appearance:'interaction-only',
      callback:token=>{turnstileToken=token;},
      'expired-callback':()=>{turnstileToken='';},
      'error-callback':()=>{turnstileToken='';},
    });
  }catch{if(container.isConnected)container.textContent='Security check could not load. Please refresh and try again.';}
}
function render(){
  app.toggleAttribute('data-christmas-look', christmasLookActive());
  app.toggleAttribute('data-compact-shop', page==='shop');
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content',christmasLookActive()?(page==='shop'?'#771722':'#113d2f'):'#a71919');
  eventCleanup?.(); eventCleanup=null;
  if(map){map.destroy();map=null;}
  if(turnstileWidgetId!==null&&window.turnstile){try{window.turnstile.remove(turnstileWidgetId)}catch{/* The old widget may already have been removed. */}}
  turnstileWidgetId=null;turnstileToken='';
  app.innerHTML=renderHeader()+(page==='shop'?renderShop():page==='checkout'?renderCheckout():page==='orders'?renderOrders():page==='events'?'<main class="shell"><nav class="catalog-tabs" aria-label="Order type"><button data-nav="shop" aria-pressed="false">Donuts</button><button data-nav="events" class="active" aria-pressed="true">Event Packages</button></nav><section data-event-preorder-root></section></main>':renderStaff())+`<footer class="footer"><strong>Roma's Donuts</strong> · ${LIVE_ORDERING?'Orders are submitted for staff confirmation':'Customer ordering concept · Local interactive preview, not a live ordering service'}</footer>`;
  app.querySelector('.mascot-greeting')?.addEventListener('animationend',()=>{mascotGreetingFinished=true;},{once:true});
  const dialog=app.querySelector('.shop-dialog');
  if(dialog){
    dialog.showModal();
    if(shopDialog.kind==='product') updatePickQuantity();
    dialog.addEventListener('cancel',event=>{event.preventDefault();closeShopDialog();});
    dialog.addEventListener('click',event=>{if(event.target===dialog)closeShopDialog();});
  }
  if(page==='checkout')mountFulfillmentCalendar(app.querySelector('[data-calendar]'),{isUnavailable:date=>isSundayPreorderTooLate(date)||isNewYearOrderCutoffReached(date)});
  if(page==='checkout'&&draft.type==='delivery')initMap();
  if(page==='checkout'&&turnstileSiteKey)void mountTurnstile();
  if(page==='events'&&eventConfig?.enabled)eventCleanup=mountEventPreorders(app.querySelector('[data-event-preorder-root]'),{config:eventConfig,call:liveCall,newCredential:newOrderCredential,loadTurnstile,initialCredential:eventCredential,addressSearchAvailable:liveAddressSearchAvailable});

}

function initMap(){
  map=mountDeliveryPinMap(document.getElementById('location-map'),{
    center:DEMO_CENTERS[draft.town]||DEMO_CENTERS['Dagupan City'],pin:draft.pin,onPin:setPin,
  });
}
function setPin(point,{lookup=true}={}){const lat=Number(point.lat),lng=Number(point.lng);if(!Number.isFinite(lat)||!Number.isFinite(lng)||Math.abs(lat)>90||Math.abs(lng)>180)return;draft.pin={lat,lng};draft.lat=lat.toFixed(6);draft.lng=lng.toFixed(6);draft.quote=null;if(!LIVE_ORDERING)draft.branch=suggestedBranch(draft.pin);const latInput=document.querySelector('[name="lat"]'),lngInput=document.querySelector('[name="lng"]');if(latInput)latInput.value=draft.lat;if(lngInput)lngInput.value=draft.lng;if(LIVE_ORDERING){if(lookup&&liveAddressSearchAvailable&&!draft.manualAddress){draft.address='';void lookupPinAddress(lat,lng);}render();if(showLiveDeliveryFee()&&page==='checkout'){clearTimeout(deliveryFeeTimer);deliveryFeeTimer=setTimeout(()=>void checkDeliveryFee(),500);}}else calculateQuote();}
async function lookupPinAddress(lat,lng){
  const requestId=++addressRequestId;
  try{const result=await liveCall('address-reverse',{latitude:lat,longitude:lng});
    if(requestId!==addressRequestId||draft.pin?.lat!==lat||draft.pin?.lng!==lng)return;
    draft.address=result.address||'';
    const input=document.getElementById('address');if(input)input.value=draft.address;
    if(!draft.address)notify('Address not found. Search for a nearby street or landmark.');
  }catch{if(requestId===addressRequestId)notify('Address lookup failed. Search for a nearby street or landmark.');}
}
function showAddressMatches(message=''){
  const container=document.getElementById('address-results');if(!container)return;
  container.innerHTML=message?`<p class="hint">${esc(message)}</p>`:addressMatches.map((item,index)=>`<button type="button" role="option" data-address-index="${index}">${esc(item.label)}</button>`).join('');
}
function searchAddresses(query){
  clearTimeout(addressSearchTimer);const requestId=++addressRequestId;
  addressMatches=[];showAddressMatches(query.trim().length<3?'Enter at least 3 characters.':'Searching…');
  if(query.trim().length<3)return;
  addressSearchTimer=setTimeout(async()=>{try{
    const result=await liveCall('address-suggest',{query:query.trim()});
    if(requestId!==addressRequestId||draft.addressQuery!==query)return;
    addressMatches=result.suggestions||[];showAddressMatches(addressMatches.length?'':'No nearby matches. Try a street or landmark, or place a pin.');
  }catch(failure){if(requestId===addressRequestId)showAddressMatches(failure.message);}},450);
}
function calculateQuote(renderAfter = true){const pin=draft.pin,branch=currentBranch();if(!pin||!branch)return;const km=haversineKm(branch,pin);draft.quote={km,fee:feeForDistance(km,db.settings.minimumFee,db.settings.perKm,db.settings.includedKm),basis:'Based on approximate branch-center pins and straight-line distance, not a road route'};if(renderAfter)render();}
async function refreshLiveConfig(){
  try{
    const result=await liveCall('config');
    livePickupLocations=result.pickupLocations;
    liveOrderingEnabled=result.orderingEnabled===true;
    liveDeliveryAvailable=result.deliveryAvailable===true;
    liveDeliveryFeeAtCheckout=result.deliveryFeeAtCheckout===true;
    liveAddressSearchAvailable=result.addressSearchAvailable===true;
    turnstileSiteKey=typeof result.turnstileSiteKey==='string'?result.turnstileSiteKey:'';
    liveDeliveryCoverage=Array.isArray(result.deliveryCoverage)&&result.deliveryCoverage.length?result.deliveryCoverage:COVERAGE;
    liveConfigError=liveOrderingEnabled?'':'Customer ordering is not open yet.';
    if(draft.type==='delivery'&&!liveDeliveryAvailable)draft.type='pickup';
    draft.branch=livePickupLocations.some(location=>location.name===draft.branch)?draft.branch:livePickupLocations[0]?.name||'';
  }catch(failure){liveConfigError=failure.message;livePickupLocations=[];liveOrderingEnabled=false;liveDeliveryAvailable=false;liveDeliveryFeeAtCheckout=false;liveAddressSearchAvailable=false;turnstileSiteKey='';draft.branch='';draft.type='pickup';}
  render();
}
function hasCustomerChatDraft(){
  if (cartRevision) return true;
  return [...app.querySelectorAll('[data-chat] [name="message"]')]
    .some(field=>field===document.activeElement || field.value.trim());
}
async function refreshLiveOrders({onlyPending=false,restartWatch=false}={}){
  const requestId=++liveOrderRefreshId;
  if(restartWatch)orderStatusChecks=0;
  lastOrderStatusCheckAt=Date.now();
  const pending=new Set(db.orders.filter(order=>order.status==='pending_confirmation').map(order=>order.orderCode));
  const receipts=onlyPending?liveReceipts.filter(receipt=>pending.has(receipt.orderCode)):[...liveReceipts];
  const results=await Promise.allSettled(receipts.map(receipt=>liveCall('customer-get',receipt).then(result=>normalizeLiveOrder(result.order))));
  if(requestId!==liveOrderRefreshId || (onlyPending&&(page!=='orders'||document.hidden||hasCustomerChatDraft())))return;
  const updates=results.filter(result=>result.status==='fulfilled').map(result=>result.value);
  const confirmed=updates.filter(order=>pending.has(order.orderCode)&&isConfirmedCustomerOrder(order.status));
  if(onlyPending){
    // Never clear previous orders or disrupt chat on a background refresh.
    if(!updates.some(order=>order.status!=='pending_confirmation'))return;
    const updatedByCode=new Map(updates.map(order=>[order.orderCode,order]));
    db.orders=db.orders.map(order=>updatedByCode.get(order.orderCode)||order);
  }else{
    const lookup=new Map(updates.map(order=>[order.orderCode,order]));
    const previous=new Map(db.orders.map(order=>[order.orderCode,order]));
    db.orders=receipts.map(receipt=>lookup.get(receipt.orderCode)||previous.get(receipt.orderCode)).filter(Boolean);
    error=results.some(result=>result.status==='rejected')?'Some orders could not be refreshed. Please try again.':'';
  }
  db.orders.sort((a,b)=>a.date.localeCompare(b.date));
  selectedId=db.orders.some(order=>order.id===selectedId)?selectedId:db.orders.at(-1)?.id||null;
  if(page==='orders'){
    render();
    if(confirmed.length)announceOrderConfirmation(confirmed.length===1
      ? `Order ${confirmed[0].orderCode} is confirmed!` : `${confirmed.length} orders are confirmed!`);
  }
}
function maybeRefreshPendingOrders(){
  if(!LIVE_ORDERING||page!=='orders'||document.hidden||hasCustomerChatDraft()
    ||orderStatusChecks>=MAX_ORDER_STATUS_CHECKS||Date.now()-lastOrderStatusCheckAt<ORDER_STATUS_CHECK_MS
    ||!db.orders.some(order=>order.status==='pending_confirmation'))return;
  orderStatusChecks++;
  void refreshLiveOrders({onlyPending:true});
}
async function submitLiveOrder(form){
  if(liveSubmitting)return;
  if(!liveOrderingEnabled){error='Customer ordering is not open yet.';render();return;}
  if(Object.keys(cart).some(id=>cart[id]>0&&!isNewOrderProductAvailable(id))){error=BITES_PAUSE_MESSAGE;render();return;}
  if(draft.type==='delivery'&&!liveDeliveryAvailable){error='Delivery requests are not open yet.';render();return;}
  if(draft.type==='pickup'&&(!draft.branch||!livePickupLocations.some(location=>location.name===draft.branch))){
    error='No verified pickup location is available yet.';render();return;
  }
  if(draft.type==='delivery'&&(!draft.pin||!liveDeliveryCoverage.includes(draft.town)
    ||!String(form.get('address')||'').trim()||!String(form.get('landmark')||'').trim())){
    error='Set a delivery pin, covered municipality, address, and landmark.';render();return;
  }
  const expectedDeliveryFee=checkedDeliveryFee();
  if(showLiveDeliveryFee()&&expectedDeliveryFee==null){error='Check the delivery fee before sending.';render();return;}
  const selectedHours=draft.type==='pickup'?livePickupLocations.find(location=>location.name===draft.branch)?.hours:null;
  if(isNewYearOrderCutoffReached(form.get('date'))){error=NEW_YEAR_ORDER_CUTOFF_MESSAGE;render();return;}
  if(isClosedFulfillmentDate(form.get('date'))){error=CHRISTMAS_CLOSURE_MESSAGE;render();return;}
  if(isSundayPreorderTooLate(String(form.get('date')||''))){
    error='Sunday orders close Friday at 4:00 PM Philippine time. Please choose another date or message Roma’s Donuts.';render();return;
  }
  if(!availableSlots(String(form.get('date')||''),new Date(),draft.type==='delivery'?DELIVERY_HOURS:selectedHours||null).includes(String(form.get('time')||''))){
    error='Order at least one day ahead. Next-day requests close at 5:00 PM Philippine time; choose an available date and time.';render();return;
  }
  const securityToken=turnstileSiteKey ? turnstileToken : '';
  if(turnstileSiteKey&&!securityToken){error='Complete the security check, then send your request.';render();return;}
  const expectedPromoPrices=displayedPromoPrices;
  liveSubmitting=true;error='';render();
  const pendingKey='romas-pending-order-credential-v1';
  let credential;
  try{credential=JSON.parse(sessionStorage.getItem(pendingKey)||'null');}catch{credential=null;}
  if(!credential||credential.fulfillmentType&&credential.fulfillmentType!==draft.type){
    credential={...newOrderCredential(),fulfillmentType:draft.type};
    sessionStorage.setItem(pendingKey,JSON.stringify(credential));
  }
  try{
    const result=await liveCall('submit',{
      ...credential,fulfillmentType:draft.type,turnstileToken:securityToken,
      ...(draft.type==='pickup'?{pickupLocation:draft.branch}:{municipality:draft.town,
        address:[String(form.get('address')||'').trim(),String(form.get('addressDetails')||'').trim()].filter(Boolean).join(', ').slice(0,300),landmark:String(form.get('landmark')||''),
        latitude:draft.pin.lat,longitude:draft.pin.lng,expectedDeliveryFee}),
      name:String(form.get('name')||''),phone:String(form.get('phone')||''),
      date:String(form.get('date')||''),time:String(form.get('time')||''),
      packaging:draft.packaging,notes:String(form.get('notes')||''),
      items:PRODUCTS.filter(product=>cart[product.id]>0).map(product=>({id:product.id,quantity:cart[product.id],expectedUnitPrice:expectedPromoPrices.get(product.id)})),
    });
    const receipt={orderCode:result.orderCode,accessToken:credential.accessToken};
    if(!liveReceipts.some(item=>item.orderCode===receipt.orderCode))liveReceipts.push(receipt);
    localStorage.setItem('romas-customer-order-receipts-v1',JSON.stringify(liveReceipts));
    sessionStorage.removeItem(pendingKey);
    cart={};
    nav('orders');
    notify(`${draft.type==='delivery'?'Delivery request':'Order'} ${result.orderCode} received for review`);
  }catch(failure){
    error=failure.message;
    if(failure.code==='delivery_quote_changed'||failure.code==='delivery_quote_required')draft.quote=null;
  }finally{liveSubmitting=false;if(page==='checkout')render();}
}
async function sendLiveChat(form){
  const order=db.orders.find(item=>item.id===form.dataset.chat);
  const receipt=liveReceipts.find(item=>item.orderCode===order?.orderCode);
  const message=String(new FormData(form).get('message')||'').trim();
  if(!receipt||!message)return;
  try{
    await liveCall('customer-message',{...receipt,message});
    await refreshLiveOrders();
    notify('Message sent to Roma’s team');
  }catch(failure){notify(failure.message);}
}
function createOrder(form){if(LIVE_ORDERING){void submitLiveOrder(form);return;}error='';const name=String(form.get('name')||'').trim(),phone=String(form.get('phone')||'').trim();const date=String(form.get('date')||''),time=String(form.get('time')||'');if(!name||!/^\+?[0-9\s-]{10,16}$/.test(phone)){error='Please enter your name and a valid mobile number.';render();return;}if(!availableSlots(date).includes(time)){error='Order at least one day ahead. Next-day pickup closes at 5:00 PM Philippine time.';render();return;}if(draft.type==='delivery'&&(!draft.pin||!draft.quote||!String(form.get('address')||'').trim()||!String(form.get('landmark')||'').trim())){error='Set the delivery pin, address and landmark to continue.';render();return;}const id=`RD-${new Date().getFullYear()}-${Math.random().toString(36).slice(2,7).toUpperCase()}`;const items=PRODUCTS.filter(p=>cart[p.id]>0).map(p=>({id:p.id,name:p.name,quantity:cart[p.id],unitPrice:p.price,unitLabel:p.unitLabel,piecesPerUnit:p.piecesPerUnit}));const order={id,name,phone,items,type:draft.type,packaging:hasLoosePieces()?draft.packaging:'box',date,time,branch:draft.branch,town:draft.town,subtotal:subtotal(),deliveryFee:draft.type==='delivery'?draft.quote.fee:0,total:quoteTotal(),status:'pending_confirmation',address:String(form.get('address')||'').trim(),landmark:String(form.get('landmark')||'').trim(),notes:String(form.get('notes')||'').trim(),pin:draft.type==='delivery'?draft.pin:null,distanceKm:draft.quote?.km||null,quoteBasis:draft.quote?.basis||'',createdAt:new Date().toISOString(),messages:[]};db.orders.push(order);save();selectedId=id;cart={};draft={type:'pickup',packaging:'box',date:firstAvailableDate(),time:'',town:'Dagupan City',branch:'Dagupan City',name:'',phone:'',address:'',landmark:'',notes:'',pin:null,quote:null};nav('orders');notify(`Preview order ${id} received`);}

function updateLiveTotals(){document.querySelectorAll('[data-subtotal]').forEach(el=>{el.textContent=money(subtotal());});document.querySelectorAll('[data-cart-count]').forEach(el=>{el.textContent=`${cartCount()} ${cartCount()===1?'item':'items'}`;});document.querySelectorAll('[data-line-total]').forEach(el=>{const p=findProduct(el.dataset.lineTotal);if(p)el.textContent=money((cart[p.id]||0)*p.price);});}

function openShopDialog(kind,id,featured=false){
  dialogOpener=kind==='cart'?'[data-open-cart]':`${featured?'.featured-offers ':'#menu '}[data-pick-product="${CSS.escape(id)}"]`;
  shopDialog={kind,id,featured};
  render();
}
function closeShopDialog(){
  const opener=dialogOpener;
  shopDialog=null;dialogOpener=null;
  render();
  if(opener) app.querySelector(opener)?.focus({preventScroll:true});
}
function updatePickQuantity(delta=0,normalize=false){
  const product=findProduct(shopDialog?.id);
  const input=app.querySelector('#pick-qty');
  if(!product||!input)return 0;
  const remaining=999-(cart[product.id]||0);
  const qty=Math.max(0,Math.min(remaining,Math.max(1,Math.floor(Number(input.value)||1)+delta)));
  if(normalize||delta)input.value=qty||1;
  app.querySelector('[data-pick-total]').textContent=priceShort(qty*product.price);
  app.querySelector('[data-pick-step="-1"]').disabled=qty<=1;
  app.querySelector('[data-pick-step="1"]').disabled=qty>=remaining;
  return qty;
}
app.addEventListener('click',event=>{
  const t=event.target.closest('button');if(!t)return;
  if(t.dataset.pickProduct){openShopDialog('product',t.dataset.pickProduct,t.hasAttribute('data-featured-photo'));return;}
  if(t.hasAttribute('data-check-delivery-fee')){clearTimeout(deliveryFeeTimer);void checkDeliveryFee();return;}
  if(t.hasAttribute('data-open-cart')){openShopDialog('cart');return;}
  if(t.hasAttribute('data-close-shop')){closeShopDialog();return;}
  if(t.dataset.pickStep){updatePickQuantity(Number(t.dataset.pickStep),true);return;}
  if(t.hasAttribute('data-pick-commit')){
    const p=findProduct(shopDialog?.id),qty=updatePickQuantity(0,true);
    if(!p||!qty||!isNewOrderProductAvailable(p.id))return;
    cart[p.id]=(cart[p.id]||0)+qty;
    if(p.type==='box')boxPreviews[p.groupId]=p.id;
    closeShopDialog();
    return;
  }
  if(t.hasAttribute('data-menu-category')){
    const category=t.dataset.menuCategory;
    menuCategory=category;render();
    app.querySelector(`[data-menu-category="${CSS.escape(category)}"]`)?.focus({preventScroll:true});
  }
});
app.addEventListener('input',event=>{if(event.target.id==='pick-qty')updatePickQuantity();});
app.addEventListener('click',event=>{const target=event.target.closest('button');if(!target)return;if(target.dataset.addressIndex!==undefined){const item=addressMatches[Number(target.dataset.addressIndex)];if(item){++addressRequestId;draft.address=item.label;draft.addressQuery=item.label;addressMatches=[];setPin({lat:item.latitude,lng:item.longitude},{lookup:false});}return;}if(target.dataset.boxPhoto){boxPreviews[target.dataset.boxGroup]=target.dataset.boxPhoto;render();return;}if(target.dataset.nav){if(LIVE_ORDERING&&target.dataset.nav==='staff'){window.location.assign('/public-ordering-staff.html');return;}nav(target.dataset.nav);return;}if(target.dataset.action==='scroll-christmas'){document.getElementById('holiday-offers')?.scrollIntoView({behavior:'smooth'});return;}if(target.dataset.action==='scroll-menu'){document.getElementById('menu')?.scrollIntoView({behavior:'smooth'});return;}if(target.dataset.catalog){catalogMode=target.dataset.catalog;menuCategory='';render();app.querySelector(`[data-catalog="${catalogMode}"]`)?.focus({preventScroll:true});return;}if(target.dataset.packaging){draft.packaging=target.dataset.packaging;render();return;}if(target.dataset.action==='add'||target.dataset.action==='dec'){const id=target.dataset.id;const product=findProduct(id);if(!product)return;if(target.dataset.action==='add'&&!isNewOrderProductAvailable(id)){notify(BITES_PAUSE_MESSAGE);return;}if(product.type==='box')boxPreviews[product.groupId]=id;const context=target.closest('.shop-dialog')?'.shop-dialog':target.closest('.featured-offers')?'.featured-offers':'#menu';const action=target.dataset.action;cart[id]=Math.min(999,Math.max(0,(cart[id]||0)+(action==='add'?1:-1)));render();(app.querySelector(`${context} [data-id="${CSS.escape(id)}"][data-action="${action}"]`)||app.querySelector(`${context} [data-id="${CSS.escape(id)}"][data-action="add"]`))?.focus({preventScroll:true});return;}if(target.dataset.type){clearTimeout(deliveryFeeTimer);deliveryFeeCheck=null;draft.type=target.dataset.type;if(draft.type==='delivery'&&!BRANCH_NAMES.includes(draft.branch))draft.branch='Dagupan City';draft.quote=null;render();if(showLiveDeliveryFee()&&draft.pin)void checkDeliveryFee();return;}if(target.dataset.select){selectedId=target.dataset.select;render();return;}if(target.dataset.staff){staffView=target.dataset.staff;render();return;}if(target.dataset.openStaff){selectedId=target.dataset.openStaff;staffView='selected';render();return;}if(target.dataset.action==='locate'){if(!navigator.geolocation){notify('Location is unavailable in this browser');return;}navigator.geolocation.getCurrentPosition(pos=>{setPin({lat:pos.coords.latitude,lng:pos.coords.longitude});notify('Pin placed at your current location');},()=>notify('Location permission was not granted'),{enableHighAccuracy:true,timeout:10000});}});
app.addEventListener('click',event=>{
  if(!event.target.closest('[data-action="focus-delivery-address"]'))return;
  const field=document.querySelector('#address:not([readonly]), #address-search');
  const destination=draft.manualAddress?document.getElementById('address'):field;
  destination?.focus({preventScroll:true});
  destination?.scrollIntoView?.({block:'center'});
});
app.addEventListener('click',event=>{if(event.target.closest('[data-action="manual-address"]')){draft.manualAddress=!draft.manualAddress;draft.address='';render();}});
app.addEventListener('click',event=>{
  const invoiceButton=event.target.closest('[data-print-invoice]');
  if(invoiceButton&&LIVE_ORDERING){
    const order=db.orders.find(item=>item.id===invoiceButton.dataset.printInvoice);
    try{
      const html=customerRetailInvoiceHtml(order?.retailInvoice, order);
      const printWindow=window.open('','_blank','width=760,height=900');
      if(!printWindow)throw new Error('Allow pop-ups to open your invoice.');
      printWindow.opener=null;
      printWindow.document.open();printWindow.document.write(html);printWindow.document.close();
    }catch(failure){notify(failure.message);}
    return;
  }
  const button=event.target.closest('[data-print-receipt]');
  if(!button||!LIVE_ORDERING)return;
  const order=db.orders.find(item=>item.id===button.dataset.printReceipt);
  try{
    const html=order.paymentStatus==='refunded'
      ? customerRefundReceiptHtml(order) : customerPaymentReceiptHtml(order);
    const printWindow=window.open('','_blank','width=760,height=900');
    if(!printWindow)throw new Error('Allow pop-ups to open your receipt.');
    printWindow.opener=null;
    printWindow.document.open();printWindow.document.write(html);printWindow.document.close();
  }catch(failure){notify(failure.message);}
});
app.addEventListener('input',event=>{const el=event.target;if(el.dataset.qty){const qty=Math.min(999,Math.max(0,Math.floor(Number(el.value)||0)));cart[el.dataset.qty]=qty;updateLiveTotals();return;}if(el.id==='menu-search'){searchTerm=el.value;const start=el.selectionStart,end=el.selectionEnd;render();const replacement=document.getElementById('menu-search');replacement?.focus({preventScroll:true});replacement?.setSelectionRange(start,end);return;}if(el.dataset.field&&el.dataset.field!=='lat'&&el.dataset.field!=='lng'){draft[el.dataset.field]=el.value;if(el.dataset.field==='addressQuery')searchAddresses(el.value);}});
app.addEventListener('input',event=>{if(event.target.id==='address-search'&&draft.address&&event.target.value!==draft.address){draft.address='';const selected=document.getElementById('address');if(selected)selected.value='';}});
app.addEventListener('change',event=>{const el=event.target;if(el.dataset.qty){const qty=Math.min(999,Math.max(0,Math.floor(Number(el.value)||0)));cart[el.dataset.qty]=qty;render();return;}if(el.dataset.status){const order=db.orders.find(o=>o.id===el.dataset.status);if(order){order.status=el.value;save();render();notify('Preview status updated');}return;}if(!el.dataset.field)return;draft[el.dataset.field]=el.value;if(el.dataset.field==='date'||el.dataset.field==='town'||el.dataset.field==='branch'){if(el.dataset.field==='town'){clearTimeout(deliveryFeeTimer);deliveryFeeCheck=null;++addressRequestId;draft.pin=null;draft.quote=null;draft.address='';draft.addressQuery='';addressMatches=[];}if(el.dataset.field==='branch'&&draft.pin){draft.quote=null;calculateQuote();}else render();}if(el.dataset.field==='lat'||el.dataset.field==='lng'){const lat=Number(document.querySelector('[name="lat"]')?.value),lng=Number(document.querySelector('[name="lng"]')?.value);if(Number.isFinite(lat)&&Number.isFinite(lng)&&lat!==0&&lng!==0)setPin({lat,lng});}});
app.addEventListener('submit',event=>{event.preventDefault();const form=event.target;if(form.id==='order-form'){createOrder(new FormData(form));return;}if(form.dataset.chat){if(LIVE_ORDERING){void sendLiveChat(form);return;}const order=db.orders.find(o=>o.id===form.dataset.chat);const message=String(new FormData(form).get('message')||'').trim();if(order&&message){order.messages.push({from:form.dataset.from,text:message,at:new Date().toISOString()});save();render();document.querySelector('.chat-messages')?.scrollTo(0,99999);}return;}if(form.id==='settings-form'){const data=new FormData(form);const next={minimumFee:Number(data.get('minimumFee')),perKm:Number(data.get('perKm')),includedKm:Number(data.get('includedKm'))};if(Object.values(next).some(v=>!Number.isFinite(v)||v<0)){notify('Enter valid nonnegative fee values');return;}Object.assign(db.settings,next);for(const name of BRANCH_NAMES){const lat=Number(data.get(`lat:${name}`)),lng=Number(data.get(`lng:${name}`));if(Number.isFinite(lat)&&Number.isFinite(lng)&&Math.abs(lat)<=90&&Math.abs(lng)<=180)db.settings.branches[name]={lat,lng,enabled:true};}if(draft.type==='delivery'&&draft.pin){draft.quote=null;draft.branch=suggestedBranch(draft.pin);if(draft.branch)calculateQuote(false);}save();notify('Preview settings saved');render();}});
window.addEventListener('storage',event=>{if(event.key===KEY){db=load();if(draft.type==='delivery'&&draft.pin){draft.quote=null;draft.branch=suggestedBranch(draft.pin);if(draft.branch)calculateQuote(false);}render();}});
render();
if(LIVE_ORDERING){
  void refreshLiveConfig();
  window.setInterval(maybeRefreshPendingOrders,15_000);
  document.addEventListener('visibilitychange',maybeRefreshPendingOrders);
  app.addEventListener('click',event=>{
    if(event.target.closest('[data-refresh-order-status]')){
      if(hasCustomerChatDraft()){notify('Send or clear your chat draft before refreshing.');return;}
      if(Date.now()-lastOrderStatusCheckAt<3000)return;
      void refreshLiveOrders({restartWatch:true});
    }
  });
}

if(LIVE_ORDERING&&EVENT_PREORDERS_UI)void liveCall('event-config').then(result=>{if(!result.enabled)return;eventConfig=result;if(eventCredential)nav('events');else if(page==='shop')render()}).catch(()=>{});


// Let a tab left open through January 4 restore the regular appearance without
// remounting a checkout form or resetting its security check.
if(christmasLookActive()) window.setTimeout(()=>{
  app.removeAttribute('data-christmas-look');
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content','#a71919');
  if(page==='shop') render();
}, CHRISTMAS_LOOK_END-Date.now()+50);

// Refresh the displayed offer when midnight passes, without touching an open checkout.
if(christmasPartyActive()) window.setTimeout(()=>{
  if(page==='shop') render();
}, CHRISTMAS_PARTY_END-Date.now()+50);

