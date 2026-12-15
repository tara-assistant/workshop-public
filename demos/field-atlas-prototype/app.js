'use strict';
let map = null;
const haptic = () => {};
const assets = [
  {id:'torino',name:'Torino',lat:45.0703,lng:7.6667,status:'normal',type:'Demo trackside vibration sensor',rms:'1.24',peak:'0.78',temp:'34',amp:25},
  {id:'milano',name:'Milano',lat:45.4854,lng:9.2045,status:'warning',type:'Demo depot bearing test stand',rms:'3.88',peak:'2.14',temp:'61',amp:67},
  {id:'bologna',name:'Bologna',lat:44.5058,lng:11.343,status:'normal',type:'Demo junction monitoring station',rms:'1.45',peak:'0.92',temp:'37',amp:29},
  {id:'firenze',name:'Firenze',lat:43.7766,lng:11.277,status:'normal',type:'Demo tunnel ventilation motor',rms:'1.68',peak:'1.05',temp:'39',amp:34},
  {id:'roma',name:'Roma',lat:41.9014,lng:12.5008,status:'warning',type:'Demo switch actuator test rig',rms:'3.42',peak:'1.89',temp:'56',amp:59},
  {id:'napoli',name:'Napoli',lat:40.8522,lng:14.2722,status:'normal',type:'Demo terminal pump monitor',rms:'1.31',peak:'0.84',temp:'33',amp:26}
];
let layer = null;
let selected = assets[1];
let filter = 'all';
const inspected = new Set();
try { JSON.parse(localStorage.getItem('field-atlas-inspected') || '[]').forEach(id => inspected.add(id)); } catch {}
function fit() { if (map) map.fitBounds(assets.map(a => [a.lat,a.lng]), {padding:[32,50],animate:false}); }
function select(a, move = true) {
  selected = a;
  document.querySelector('#name').textContent = a.name;
  document.querySelector('#description').textContent = a.type;
  const status = document.querySelector('#status');
  status.className = 'status ' + a.status;
  status.textContent = a.status === 'warning' ? 'Synthetic alert · investigate in demo' : 'Synthetic healthy reading';
  ['rms','peak','temp'].forEach(k => document.querySelector('#'+k).textContent = a[k]);
  let path = '';
  for (let i = 0; i <= 100; i++) {
    const baseline = 5 + Math.abs(Math.sin(i * 2.4)) * 4;
    const peak = a.amp * Math.exp(-1 * ((i-28)/2.2)**2) + a.amp * .6 * Math.exp(-1 * ((i-57)/3)**2) + a.amp * .3 * Math.exp(-1 * ((i-81)/2)**2);
    path += (i ? 'L' : 'M') + (i*3) + ',' + (78-baseline-peak);
  }
  document.querySelector('#spectrum').setAttribute('d',path);
  document.querySelector('#spectrum').setAttribute('stroke',a.status === 'warning' ? '#a44c21' : '#286f51');
  const done = inspected.has(a.id);
  document.querySelector('#inspect').textContent = done ? 'Inspected ✓ · undo' : 'Mark inspected on this device';
  document.querySelector('#inspection').textContent = done ? 'Marked inspected locally. This is only a demo checklist, not a maintenance clearance.' : a.status === 'warning' ? 'Illustrative elevated reading. Compare the sample with neighbouring assets; no real fault diagnosis is implied.' : 'This synthetic sample has lower amplitude than the warning assets. No real health conclusion is implied.';
  document.querySelectorAll('.node').forEach(b => b.setAttribute('aria-pressed',String(b.dataset.id === a.id)));
  if (move && map) map.setView([a.lat,a.lng],8,{animate:false});
  haptic();
}
function render() {
  if (layer) layer.clearLayers();
  document.querySelector('#nodes').replaceChildren();
  assets.filter(a => filter === 'all' || a.status === filter).forEach(a => {
    const b = document.createElement('button');
    b.className = 'node'; b.dataset.id = a.id;
    b.setAttribute('aria-pressed',String(selected.id === a.id));
    const name = document.createElement('b'); name.textContent = a.name;
    const state = document.createElement('span'); state.textContent = inspected.has(a.id) ? 'Inspected ✓' : a.status === 'warning' ? 'Needs a look' : 'Healthy sample';
    b.append(name,state); b.onclick = () => select(a);
    document.querySelector('#nodes').append(b);
    if (layer) {
      const marker = L.marker([a.lat,a.lng], {title:a.name,alt:a.name,icon:L.divIcon({className:'asset-pin',html:'<div class="pin '+a.status+'">'+(a.status === 'warning' ? '!' : '·')+'</div>',iconSize:[32,32],iconAnchor:[16,16]})});
      marker.on('click',() => select(a)); layer.addLayer(marker);
    }
  });
}
if (window.L) {
  map = L.map('map',{zoomControl:false}).setView([43.2,11],6);
  L.control.zoom({position:'bottomright'}).addTo(map);
  const tiles = L.tileLayer('https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png', {subdomains:'abcd',maxZoom:18,attribution:'© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors © <a href="https://carto.com/attributions">CARTO</a>'}).addTo(map);
  tiles.on('tileerror',() => { const n = document.querySelector('#mapNotice'); n.style.display = 'block'; n.textContent = 'Some map tiles are unavailable. The asset list and demo inspection controls still work.'; });
  L.polyline(assets.map(a => [a.lat,a.lng]),{color:'#507963',weight:2,dashArray:'5 8',opacity:.6,interactive:false}).addTo(map);
  layer = L.layerGroup().addTo(map); fit();
  window.addEventListener('resize',() => map.invalidateSize());
} else { const n = document.querySelector('#mapNotice'); n.style.display = 'block'; n.textContent = 'Map library unavailable. Use the asset buttons below to explore the demo.'; }
render(); select(selected,false);
document.querySelectorAll('[data-filter]').forEach(b => b.onclick = () => {
  filter = b.dataset.filter;
  document.querySelectorAll('[data-filter]').forEach(c => c.setAttribute('aria-pressed',String(c === b)));
  const next = assets.find(a => filter === 'all' || a.status === filter);
  if (filter !== 'all' && selected.status !== filter) select(next,false);
  render(); fit(); haptic();
});
document.querySelector('#inspect').onclick = () => {
  if (inspected.has(selected.id)) inspected.delete(selected.id); else inspected.add(selected.id);
  try { localStorage.setItem('field-atlas-inspected',JSON.stringify([...inspected])); } catch {}
  render(); select(selected,false);
};
document.querySelector('#reset').onclick = () => { fit(); haptic(); };
window.__demo = {assets,select,filter:() => filter,inspected,map};
