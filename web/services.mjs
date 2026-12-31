import {modes,services,linesFor,lengthOf,stopPoints} from '/transit.mjs'
import {button as b,esc,panel,$} from './ui.mjs'
import {units} from './map.mjs'
import {silhouette,picture,observeArt} from './art.mjs'

function toggle(s,key,name,col,amount=''){
  const visible=s.layers[key]!==false
  return '<button data-action="layer-'+key+'" aria-pressed="'+visible+'" class="line '+(visible?'':'off')+'">'+
    (col?'<i style="background:'+col+'"></i>':'')+esc(name)+' <small>'+amount+'</small><img alt="" src="/icons/'+(visible?'eye':'eye-off')+'.svg"></button>'
}
const badge=t=>'<span class="badge" style="border-color:'+t.color+'">'+esc(t.code)+'</span>'
export function serviceTab(s){
  const lines=linesFor(s),n=s.city.network.filter(e=>e.tram).length
  const types=new Set(lines.map(f=>f.transport.type))
  const places=s.city.markers.concat(s.plan.features.filter(f=>f.service&&!['archived','declined'].includes(f.status)))
  return '<h3>Transport</h3>'+b('tool-transit','bus','Plan a line','primary')+
    (s.isolate?b('showall',null,'Restore lines & markers','outline'):'')+
    toggle(s,'lines','Route lines','#087765',lines.length)+toggle(s,'stops','Stops & transfers','#315c76')+
    toggle(s,'reach','400 m radius','#91bbc1')+
    toggle(s,'cargo','Cargo routes','#83523a')+toggle(s,'tracks','Tram tracks','#7065ae',n)+
    (s.layers.reach?'<small>400 m from visible stops, ignoring barriers.</small>':'')+
    (s.layers.tracks&&!s.layers.roads?'<small>Turn on roads to see tram tracks.</small>':'')+
    (lines.length?'<h3>By mode</h3>'+Array.from(types).map(t=>toggle(s,'type_'+t,modes[t][0],modes[t][1],lines.filter(f=>f.transport.type===t).length)).join('')+
    '<h3>Lines</h3>'+lines.map(f=>'<button class="tile routeCard drawing" data-action="'+(f.status?'select-':'route-')+esc(f.id)+'">'+
      '<span class="drawing-shape" style="color:'+esc(f.transport.color)+'">'+silhouette(f)+'</span><span>'+badge(f.transport)+'<strong>'+esc(f.name)+'</strong><small>'+esc(f.status|| (f.savedPath?'Saved lane path':f.approximate?'Saved waypoints':f.curves?'Export':'Example'))+' · '+f.transport.stops.length+' stops</small></span></button>').join(''):
    '<small>No transit lines in this view.</small>')+
    (lines.some(f=>f.approximate)?'<p>Dashed saved routes join waypoints in order. Vehicle paths may differ.</p>':'')+
    '<h3>City services</h3>'+toggle(s,'facilities','Service markers','#ad4b4a',places.length)+
    Object.entries(services).map(([k,[label,,col]])=>{
      const n=places.filter(p=>p.service===k).length
      return n?toggle(s,'svc_'+k,label,col,n):''
    }).join('')+b('tool-pin','map-pin','Add a service pin','outline')+
    '<h3>Route guides</h3>'+b('mapview','upload','Open .cs2map','outline')+
    (s.city.transit!==s.city.observedTransit?b('unload',null,'Restore save lines'):'')+
    '<small>Replaces route guides for this session only.</small>'
}
function options(dict,current){
  return Object.entries(dict).map(([v,[label]])=>'<option value="'+v+'" '+(v===current?'selected':'')+'>'+esc(label)+'</option>').join('')
}
export function fields(f){
  if(f.kind==='pin')return '<label>Location type<select id="service"><option value="">General pin</option>'+options(services,f.service)+'</select></label>'
  if(f.kind!=='transit')return ''
  const t=f.transport
  return '<div class="row"><label>Mode<select id="vehicle">'+options(modes,t?.type||'bus')+'</select></label>'+
    '<label>Line<input id="routeCode" maxlength="10" value="'+esc(t?.code||'1')+'"></label>'+
    '<label>Color<input type="color" id="routeColor" value="'+(t?.color||modes.bus[1])+'"></label></div>'+
    '<label class="row"><input type="checkbox" id="cargo" '+(t?.cargo?'checked':'')+'> Cargo service</label>'+
    '<h3>Stops in travel order</h3><p>Leave a name blank to use the point as a bend.</p>'+
    '<div class="stopList">'+f.points.map((_,i)=>{
      const name=t?t.stops.find(a=>a.index===i)?.name||'':('Stop '+(i+1))
      return '<label class="row">'+(i+1)+'<input data-stop="'+i+'" value="'+esc(name)+'" maxlength="100" placeholder="Bend"></label>'
    }).join('')+'</div>'
}
export function readFields(f){
  if(f.kind==='pin')return {service:$('#service').value||null}
  if(f.kind!=='transit')return {}
  const stops=Array.from(document.querySelectorAll('[data-stop]'),input=>({index:Number(input.dataset.stop),name:input.value.trim()})).filter(s=>s.name)
  return {transport:{type:$('#vehicle').value,code:$('#routeCode').value.trim(),color:$('#routeColor').value,cargo:$('#cargo').checked,stops}}
}
export function itinerary(f){
  const t=f.transport
  return '<p>'+badge(t)+' '+esc(modes[t.type][0])+(t.cargo?' · Cargo':'')+' · '+units(f.curveLength??lengthOf(f.points))+' · '+t.stops.length+' stops</p>'+
    (f.approximate?'<div class="notice">Saved waypoint order. Lines between waypoints are approximate.</div>':'')+
    (f.savedPath?'<p>Saved lane path in travel order. Stop markers show boarding points and may sit away from the vehicle path.</p>':f.curves?'<p>Stops appear in file order. Travel order is unavailable.</p>':'')+
    '<div class="row">'+b('isolate',null,'Isolate','outline')+b('showall',null,'Show all','outline')+'</div>'+
    '<div class="stopList">'+stopPoints(f).map(({name},i)=>'<button class="stop" style="border-color:'+t.color+'" data-action="station-'+i+'">'+(i+1)+' · '+esc(name)+'</button>').join('')+'</div>'
}
export function showService(s){
  if(s.route)panel(s.route.name,'<div class="mark">'+(s.city.demo?'Example':'Observed')+'</div>'+itinerary(s.route))
  else if(s.group)panel(s.group.members[0].name,'<div class="mark">'+s.group.lines.size+' lines nearby</div>'+
    Array.from(s.group.lines.values(),f=>'<button class="tile" data-action="'+(f.status?'select-':'route-')+esc(f.id)+'">'+badge(f.transport)+esc(f.name)+'</button>').join('')+'<p>Nearby symbols merge at this zoom. Confirm pedestrian access before treating these stops as an interchange.</p>')
  else if(s.place){
    const p=s.place
    panel(p.name,'<div class="mark">'+esc(services[p.service]?.[0]||'Building lot')+'</div><p>'+esc(p.source.flags?.join(' · '))+'</p><p>Game X '+Math.round(p.point[0])+' · Z '+Math.round(-p.point[1])+'</p>'+
      (p.source.district?'<p>Saved boundary · '+esc(p.source.district)+'</p>':'')+(p.source.lot?'<p>Declared lot '+esc(p.source.lot.join(' × '))+' cells</p>':'')+'<p>Saved location. Current activity and capacity have not been checked.</p>')
  }
}
export function siteForm(){
  return '<hr><h3>Find a building for this site</h3><form id="siteForm"><label>Package or ID<input id="siteQuery" required maxlength="100" minlength="3" placeholder="e.g. Roundhouse"></label>'+
   '<label>Building (optional)<input id="member" maxlength="100"></label><label>Access<select id="access"><option value="road">Road</option><option value="road+rail">Road and rail</option></select></label><button class="outline">Find candidates</button></form><div id="siteResults"></div>'
}
export function evidenceLine(asset){
  const e=asset.saveEvidence
  if(!e)return asset.referencedBySave?' · In save registry':''
  const labels={'group-supported':'Consistent package group','name-only':'Name match only',ambiguous:'Several possible sources',
    'not-referenced':'Absent from registry',unavailable:'Registry unavailable',conflicting:'Conflicting package evidence'}
  return '<small>'+esc(labels[e.status]||'Source unknown')+
    (e.placedCount==null?'':' · '+esc(e.placedCount)+' matching buildings')+
    (e.lotMatch==='different'?' · Lot dimensions differ':'')+'</small>'
}
export function renderMatches(r,box){
  const counts=r.counts
  const dist=n=>Number.isFinite(n)?units(n):'unknown'
  const inspector=box.closest('#inspector')
  inspector.stopSiteArt?.()
  box.innerHTML='<p>'+counts.matched+' matching lots · '+counts.unknownLot+' unknown · '+counts.noFit+' did not fit the tested positions</p>'+
    (r.warnings||[]).map(v=>'<p>'+esc(v)+'</p>').join('')+
    r.matches.map((m,i)=>'<div class="tile">'+picture+'<b>'+esc(m.name)+'</b><small>'+esc(m.packageName)+' · '+m.lotMetres.width+' × '+m.lotMetres.depth+' m</small>'+
      '<details><summary>Access &amp; source</summary>'+evidenceLine(m)+'<small>Road '+dist(m.roadDistanceM)+' · Rail '+dist(m.railDistanceM)+'</small></details><p>'+esc(m.issues.join(', ')||'Verify in game')+'</p>'+
      b('preview-'+i,'scan','Preview','outline')+b('reserve-'+i,'map-pin','Pin site','outline')+'</div>').join('')+
    '<p>Estimates use the lot and nearby terrain. Entitlement, entrance geometry, in-game unlocks and placement still need verification.</p>'
  inspector.stopSiteArt=observeArt(box,r.matches.map(m=>({...m,assetName:m.name})))
}
