// One Leaflet picker for regular and event delivery. The caller owns the pin.
export const DELIVERY_MAP_CENTERS = {
  'Dagupan City':[16.043,120.334], 'Santa Barbara':[16.001,120.401], 'Binmaley':[16.032,120.270],
  'Mangaldan':[16.072,120.403], 'Calasiao':[16.012,120.361], 'San Carlos':[15.927,120.349],
};
export function mountDeliveryPinMap(container,{center,pin,onPin,L=window.L}){
  if(!container||!L)return null;
  container.replaceChildren();
  const map=L.map(container).setView(pin?[pin.lat,pin.lng]:center,pin?14:12);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',{
    maxZoom:19,attribution:'&copy; OpenStreetMap contributors',
  }).addTo(map);
  let marker=null;
  function setMarker(point,{recenter=false}={}){
    if(!point){
      marker?.remove();marker=null;
      return;
    }
    if(marker)marker.setLatLng(point);
    else{
      marker=L.marker(point,{draggable:true}).addTo(map);
      marker.on('dragend',()=>onPin(marker.getLatLng()));
    }
    if(recenter)map.setView([point.lat,point.lng],Math.max(14,map.getZoom()));
  }
  setMarker(pin);
  map.on('click',event=>onPin(event.latlng));
  const timer=setTimeout(()=>map.invalidateSize(),150);
  return {setMarker,setCenter:center=>map.setView(center,12),resize:()=>map.invalidateSize(),
    destroy(){clearTimeout(timer);map.remove();}};
}
