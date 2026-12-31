import {assetTile,browseArt,planList,pinAction,observeArt,picture,silhouette,groupLevels,projectPreviews} from './art.mjs'
import {memberRef} from '/asset-pin.mjs'
import {pinDetails,pinLayer,showArtwork} from './pins.mjs'
import {paintDock,paintSidebar,curveIcon} from './hud.mjs'
import {routeModes,routePrompt} from '/route-drawing.mjs'
import {traceRail} from '/rail-trace.mjs'
import {buildingForm,buildingResults} from './explore.mjs'
import {auditForm} from './audit.mjs'
import {display,units,colors,zoneColors} from './map.mjs'
import {analyzeDesign} from '/geometry/index.mjs'
import {fields,serviceTab,itinerary,siteForm,evidenceLine} from './services.mjs'
import {$,esc,icon,button} from './controls.mjs'
export {$,esc,icon,button}
const b=button
export const tools={pan:['hand','Select / pan',''],sketch:['pencil','Sketch','Drag a freehand line'],pin:['map-pin','Landmark','Click to place a landmark'],area:['vector-polygon','Area','Click the corners of a site'],road:['route','Road','Click along a road alignment'],rail:['train-track','Rail','Click along a rail alignment'],transit:['bus','Transit line','Click stops and bends in travel order'],measure:['ruler','Measure','Click points to measure']}
export const layers=[
  ['Base map',['roads','Streets & highways',''],['rails','Railways',''],['walk','Pedestrian paths','#98591f'],['cycle','Cycle routes','#087960'],['lots','Building lots','#b5ae99'],['zoneGrid','Zoning squares','#367a77'],['zoning','Saved zoning','#cd9448'],['districts','District boundaries','#677749'],['power','Power lines & cables','#99366a'],['pipe','Water & sewage pipes','#006885'],['waterways','Shipping lanes','#3b849a'],['water','Water depth','#8dc3cd'],['relief','Terrain relief','#c3d1ab'],['contours','Contours · 5 m','#aba890'],['names','Place labels','#405355']],
  ['Planning',['draft','Drafts',colors.sketch],['review','In review',colors.review],['accepted','Accepted','#148268']]
]
export function historyControls(s){
  for(const key of ['undo','redo']){
    const button=$('#commands [data-action="'+key+'"]')
    if(!button)continue
    const lots=s.blockPick
    const area=s.tool==='area'&&!s.buffer
    const available=lots?(lots.drawing?key==='undo'&&lots.draft.length:lots.positionHistory?.[key]):
      area?key==='undo'&&s.ink.length:
      s.alignment?(key==='undo'?s.alignment.previous:s.routeRedo.length):s.plan?.[key]
    button.disabled=!available
    button.title=(key==='undo'?'Undo':'Redo')+(lots?.drawing||area?' corner':lots?' position':s.alignment?' route click':'')
    button.setAttribute('aria-label',button.title)
  }
}
export function toolbar(s){
  historyControls(s)
  $('#toolbar').innerHTML=Object.entries(tools).map(([key,[n,title]])=>b('tool-'+key,n,'',key===s.tool?'active':'',title)).join('')+
    b('drawLots','panels-top-left',s.parkedLots?'Resume lots':'Lots','lot-tool'+(s.parkedLots?' paused':''),s.parkedLots?'Resume lots':s.blockPick?'Pause lots':'Draw lots or trace a site')
  $('#map').style.cursor=s.tool==='pan'?'grab':'crosshair'
  paintDock($('#toolbar'),s)
  const hint=$('#hint')
  hint.hidden=s.tool==='pan'&&!s.buffer&&!s.railPick
  if(s.alignment){
    const draft=s.alignment,mode=s.routeMode
    const choices=Object.entries(routeModes).map(([key,label],i)=>
      '<button data-action="curve-'+key+'" aria-pressed="'+(mode===key)+'" aria-keyshortcuts="'+(i+1)+'" title="'+label+' ('+(i+1)+')">'+
      curveIcon(key)+'<span>'+label+'</span><kbd aria-hidden="true">'+(i+1)+'</kbd></button>').join('')
    hint.innerHTML='<div class="route-tools"><div role="group" aria-label="Drawing mode">'+choices+'</div>'+
      '<span aria-live="polite">'+routePrompt(draft,mode)+(draft.length?' · '+units(draft.length):'')+'</span>'+
      b('finish','check','Finish','primary','Finish (Enter)')+b('back','undo-2','','','Undo last click (Backspace)')+
      b('redo','redo-2','','','Redo click (Ctrl+Shift+Z)')+b('cancel','x','','','Cancel (Esc)')+'</div>'
    hint.querySelector('[data-action=finish]').disabled=!draft.cubics.length||!!draft.handles.length
    hint.querySelector('[data-action=back]').disabled=!draft.previous
    hint.querySelector('[data-action=redo]').disabled=!s.routeRedo.length
    return
  }
  if(s.railPick){
    $('#map').style.cursor='crosshair'
    hint.innerHTML=(s.base?'Choose the last rail segment':'Choose the first rail segment')+b('cancel','x','','','Cancel trace')
    return
  }
  const length=s.ink.reduce((l,p,i,a)=>i?l+Math.hypot(p[0]-a[i-1][0],p[1]-a[i-1][1]):0,0)
  hint.innerHTML=s.buffer?'Drag handles, then save or cancel':tools[s.tool][2]+(s.ink.length>1?' · '+units(length):'')+
    (s.ink.length>=(s.tool==='area'?3:2)?b('finish','check','Finish','primary'):'')+(s.ink.length?b('back','undo-2','','','Remove last point'):'')+b('cancel','x','','','Cancel')
}
function referencePanel(a){
  return '<div id="comparison"><h3>Network comparison</h3>'+
    (a?a.groups.map(g=>'<p>'+g.matched+' matching '+g.kind+'<br>'+ (g.saved-g.matched)+' save only · '+(g.reference-g.matched)+' file only</p>').join('')+
      a.warnings.map(w=>'<small>'+esc(w)+'</small>').join('')+
      (a.differences.length?'<p><b style="color:#175fc4">Blue</b> shows current save geometry. <b style="color:#a3276c">Pink dashes</b> show archived geometry. Segments may have split or changed.</p>'+
        b('difference','scan','Next difference'+(a.index>=0?' · '+(a.index+1)+' / '+a.differences.length:''),'outline'):'<p>All horizontal controls match within 3 cm.</p>')+
      b('uncompare','x','Clear comparison','line'):b('reference','layers','Compare .cs2map','outline')+
      '<small>Compare roads and rails in this browser. Your plans stay separate.</small>')+'</div>'
}
function layerReport(c){
  const {observed:o}=c
  const counts={'Terrain':c.terrain.width+' × '+c.terrain.height,'Water':c.water.width+' × '+c.water.height,
    'Roads':c.roads,'Rail':c.rails,'Shipping lanes':o.shipping,'Standalone paths':c.pathCount,
    'Power edges':o.power,'Pipe edges':o.pipe,'Buildings':o.buildings,'Districts':c.districtCount,'Painted zone cells':c.zonedCells,'Stops':o.stops,
    'Outside connections':o.connections,'Transit lines':c.lineCount,'Complete lane paths':o.lanePaths,'Prefab entries':o.prefabs,'Unresolved road or rail types':o.unresolved}
  return '<details class="audit"><summary>Map data · '+(c.demo?'example':'saved snapshot')+'</summary>'+
    '<p>'+esc(c.createdAt?new Date(c.createdAt).toLocaleString():'Synthetic map')+' · '+esc(c.id.slice(0,8))+'</p>'+
    Object.entries(counts).map(([name,n])=>'<div class="row"><small>'+name+'</small><span class="spacer"></span><small>'+esc(n?.toLocaleString()??'Unknown')+'</small></div>').join('')+
    '<p>Zero means no matching records were read. Unknown means the snapshot lacks that information. These counts exclude plans and temporary route imports.</p></details>'
}
export function sidebar(s){
  s.closeMemberArt?.()
  s.closePlanArt?.()
  s.closePackageArt?.()
  s.byBuilding??=true
  const all=s.plan.features.filter(display),count=key=>all.filter(f=>f.status===key).length,pending=count('review')
  $('#tabs').innerHTML=['Layers','Transit','Plans','Assets'].map(t=>b('tab-'+t,null,t+(t==='Plans'&&pending?' ('+pending+')':''),s.tab===t?'chosen':'')).join('')
  $('#revision').textContent='Revision '+s.plan.revision+'  ·  '+s.city.roads.toLocaleString()+' roads  ·  '+s.city.rails.toLocaleString()+' rails'
  historyControls(s)
  const el=$('#contents'),top=el.dataset.panel===s.tab?el.scrollTop:0
  el.dataset.panel=s.tab
  if(s.tab==='Layers'){
    el.innerHTML=layers.map(([title,...list])=>'<h3>'+title+'</h3>'+list.filter(([k])=>k==='waterways'?s.city.waterways:k==='power'||k==='pipe'?s.city.observed[k]:k==='zoning'?s.city.zonedCells:k==='districts'?s.city.districtCount:k==='walk'||k==='cycle'?s.city.pathCount||s.city.network.some(e=>e.pedestrian||e.cycle):true).map(([key,label,col])=>
      '<button class="line '+(s.layers[key]?'':'off')+'" data-action="layer-'+key+'" aria-pressed="'+s.layers[key]+'"><i class="'+key+'" style="background-color:'+col+'"></i>'+label+(title==='Planning'?' <small>'+count(key)+'</small>':'')+icon(s.layers[key]?'eye':'eye-off')+'</button>').join('')).join('')+
      (s.layers.zoneGrid&&!s.blockPick?'<button class="line" data-action="layer-zoneSnap" aria-pressed="'+s.layers.zoneSnap+'">Snap to corners'+icon(s.layers.zoneSnap?'check':'square')+'</button>'+
        '<small>Zoom to street level for 8 m cells. Solid lines follow saved cells. Dashes show estimates. Hold Alt to skip snapping.</small>':'')+
      (s.layers.zoning&&s.city.zoning?'<h3>Painted cells · '+s.city.zonedCells.toLocaleString()+'</h3>'+
        Object.entries(zoneColors).map(([k,col])=>'<button class="line '+(s.layers['zone_'+k]?'':'off')+'" data-action="layer-zone_'+k+'" aria-pressed="'+s.layers['zone_'+k]+'"><i style="background:'+col+'"></i>'+k[0].toUpperCase()+k.slice(1)+icon(s.layers['zone_'+k]?'eye':'eye-off')+'</button>').join('')+
        '<small>Classes inferred from saved zone codes. Select an exposed zone to see its prefab.</small>':'')+
      (all.some(f=>f.author==='legacy')?'<h3>Atlas overlays</h3>'+[['legacy','Earlier plans'],['former','Retired tracks']].map(([k,t])=>b('layer-'+k,s.layers[k]?'eye':'eye-off',t,'line '+(s.layers[k]?'':'off'))).join('')+'<small>Approximate locations. Also filtered by plan status.</small>':'')+
      pinLayer(s,all)+(pending?b('review','git-pull-request',pending+' awaiting review','tile review'):'')+
      (s.city.rails?b('traceStart','train-track','Trace saved rail','outline'):'')+
      b('surveyView','scan','Survey visible area','outline')+referencePanel(s.comparison)+'<label>Plan opacity<input aria-label="Plan opacity" type="range" id="opacity" min=".1" max="1" step=".05" value="'+s.opacity+'"></label><hr><h3>Map views</h3>'+
      s.views.map(([name],i)=>b('view-'+i,'scan',name,'line')).join('')+'<hr><p>Drag to pan. Scroll to zoom. Select a street or track to inspect the saved alignment.</p>'+layerReport(s.city)
  }else if(s.tab==='Transit'){
    el.innerHTML=serviceTab(s)
  }else if(s.tab==='Plans'){
    const older=all.filter(f=>f.status==='review'&&f.snapshot!==s.city.id).length
    el.innerHTML=pinLayer(s,all)+(older?b('updates-0','refresh-cw','Check '+older+' older proposal'+(older===1?'':'s'),'tile review'):'')+'<h3>Plans & annotations</h3><input id="filter" type="search" placeholder="Find by name or note" aria-label="Filter plans" value="'+esc(s.filter)+'"><div id="drawings"></div>'
    drawings(s)
  }else{
    el.innerHTML='<div class="row assetTabs">'+b('byBuilding','building-2','Buildings',s.byBuilding?'active':'')+
      b('packages','package','Packages',s.byBuilding?'':'active')+'</div>'+(s.byBuilding?buildingForm(s):
      '<form id="search"><input type="search" aria-label="Package name or ID" id="query" required minlength="3" maxlength="100" placeholder="Package name or ID" value="'+esc(s.query)+'">'+
      '<input id="asset" aria-label="Building name" maxlength="100" placeholder="Building name (optional)" value="'+esc(s.asset)+'"><button class="primary">Search packages</button></form><div id="results"></div>')
    if(s.byBuilding)buildingResults(s);else results(s)
  }
  paintSidebar($('#tabs'),el)
  if(s.tab==='Projects')projectPreviews(el,s)
  el.scrollTop=top
}
export function updateDialog(data){
  const dialog=$('#updates'),list=$('#updateList'),buttons=$('#updateActions')
  const end=data.offset+data.items.length
  list.innerHTML=data.items.map(v=>{
    const message=!v.canRefresh?v.reason:v.checks?
      'Warnings '+(v.checks.previous??'?')+' → '+v.checks.current+' · '+v.checks.ties+' ties'+(v.checks.codes.length?' · '+v.checks.codes.join(', '):''):'Shape only'
    return '<label><input type="checkbox" '+(v.canRefresh?'checked':'disabled')+' value="'+esc(v.id)+'"><span>'+
      esc(v.name)+' · '+v.kind+'<small>'+esc(message)+'</small></span></label>'
  }).join('')
  buttons.innerHTML=(data.offset?b('updates-'+(data.offset-25),null,'Previous'):'')+
    '<small>'+(data.offset+1)+'–'+end+' of '+data.total+'</small>'+
    (end<data.total?b('updates-'+end,null,'Next'):'')+'<div class="spacer"></div>'+b('applyUpdates',null,'Refresh selected','primary')
  const button=buttons.querySelector('[data-action="applyUpdates"]')
  list.onchange=()=>{
    const count=list.querySelectorAll(':checked').length
    button.disabled=!count
    button.querySelector('span').textContent='Refresh selected ('+count+')'
  }
  list.onchange()
  list.scrollTop=0
  if(!dialog.open)dialog.showModal()
}

export function drawings(s){
  const items=s.plan.features.filter(f=>display(f)&&((f.assetRef?.assetName||'')+' '+(f.assetRef?.packageName||'')+' '+f.name+' '+f.kind+' '+f.note+' '+(f.category||'')+' '+(f.group?.title||'')).toLowerCase().includes(s.filter.toLowerCase()))
  planList($('#drawings'),s,items)
}
export function results(s){
  const el=$('#results');if(!el)return
  s.closePackageArt?.()
  if(s.searching){el.textContent='Reading local package headers…';return}
  if(!s.inventory){el.textContent=s.error||'';return}
  const {total,packages,offset,warnings}=s.inventory
  const refs=[]
  el.innerHTML=((warnings||[]).includes('origin-census-partial')?'<p>Incomplete package scan. Check sources.</p>':'')+
    '<div class="row"><strong>'+total+(total===1?' package':' packages')+'</strong>'+
    (offset?b('page-'+(offset-40),null,'Previous'):'')+(packages.some(p=>p.assetCount>offset+40)?b('page-'+(offset+40),null,'Next 40 assets'):'')+'</div>'+
    packages.map((p,i)=>'<article class="pack-result"><div class="pack-title"><b>'+esc(p.name)+'</b><small>'+esc(p.status)+' · '+(p.assetCount||0)+' assets</small></div>'+
      (p.issues?.length?'<small class="asset-notice">'+esc(p.issues.join(', '))+'</small>':'')+
      (p.hasThumbnail?'<button class="pack-cover" title="View package cover" data-action="cover-'+i+'" id="cover'+i+'">'+picture+'</button>':'')+
      '<details><summary>Package details</summary><small>'+esc(p.id)+' · '+esc(p.version)+'</small>'+
      (p.coverReview?'<p>'+esc(p.coverReview.visible.join(', '))+'</p>':'')+'</details>'+
      '<div class="asset-grid">'+(p.assets||[]).map((a,j)=>{
        refs.push(memberRef(a,p))
        return assetTile({name:a.name,pack:a.type==='BuildingPrefab'?'':a.type,lot:a.lotCells,
          details:evidenceLine(a)+(a.lotCells?'<small>'+esc(a.lotCells.width)+' × '+esc(a.lotCells.depth)+' cells</small>':'')+
            (a.visualReview?'<p>'+esc(a.visualReview.visible.join(', '))+'</p>':''),
          actions:pinAction('asset-'+i+'-'+j,a.name)})
      }).join('')+'</div></article>').join('')
  groupLevels(el,refs,s.inventory)
  const stop=browseArt(el,refs)
  const covers=observeArt(el,packages.filter(p=>p.hasThumbnail).map(p=>({coverOnly:true,packageId:p.id,version:p.version,packageName:p.name})),'.pack-cover figure')
  s.closePackageArt=()=>{stop();covers();s.closePackageArt=null}
}
export function profile(a,base=false){
  if(!a)return ''
  const heights=a.profile.map(p=>base?p.height:p.elevation),min=Math.min(...heights),max=Math.max(...heights)
  const coords=a.profile.map((p,i)=>[Math.round(280*p.distance/(a.length||1)),Math.round(59-52*(heights[i]-min)/(max-min||1))].join(',')).join(' ')
  return '<h3>'+(a.designed?'Designed profile':base?'Saved alignment':'Ground profile')+'</h3><div class="row"><b>'+units(a.length)+'</b><div class="spacer"></div><span>'+(a.maxGrade==null?'Grade unknown':a.maxGrade.toFixed(2)+'% peak')+'</span></div>'+
    '<svg class="profile" viewBox="0 0 280 64" preserveAspectRatio="none"><polygon fill="#b9d9ca" points="0,64 '+coords+' 280,64"/><polyline fill="none" stroke="#146050" stroke-width="2" points="'+coords+'"/></svg><small>'+min.toFixed(1)+'–'+max.toFixed(1)+' m elevation'+(base?(a.minRadius!=null?' · '+units(a.minRadius)+' min radius':''):' · '+units(a.waterLength)+' over water')+'</small>'+
    a.issues.map((issue,i)=>b('issue-'+i,null,issue.message,'notice')).join('')
}
export function panel(title,body){
  const el=$('#inspector')
  el.stopSiteArt?.()
  el.hidden=false
  el.innerHTML='<div class="row"><h2>'+esc(title)+'</h2><div class="spacer"></div>'+b('close','x','','','Close')+'</div>'+body
  el.scrollTop=0
}
function railReport(e,s){
  const report=s.trace??traceRail(s.city,{snapshot:s.city.id,fromId:e.id})
  s.railConnections=report.connections
  const start=b('traceFrom','train-track',s.trace?'Trace another path':'Trace from here','primary')
  if(!s.trace)return '<hr><h3>Saved connections</h3>'+connectionList(report.connections)+(s.railPick?'':start)
  if(!report.connected)return '<div class="notice">No connected path between these saved segments.</div>'+start
  const {largestTurn:turn,steepest,tightest,unknownGrades}=report
  const count=(n,label)=>n+' '+label+(n===1?'':'s')
  return '<hr><h3>Saved rail path</h3><p>'+units(report.length)+' · '+count(report.path.length,'segment')+' · '+count(report.junctionCount,'junction')+'</p>'+
    (turn?b('traceTurn','scan','Sharpest turn · '+turn.deflection.toFixed(1)+'°','outline'):'')+
    (steepest?b('traceGrade','scan','Peak grade · '+steepest.grade.toFixed(2)+'%',steepest.grade>1.0000001?'notice':'outline'):'')+
    (tightest?b('traceRadius','scan','Tightest curve · '+units(tightest.radius),'outline'):'')+
    (unknownGrades?'<small>Grade unavailable on '+count(unknownGrades,'segment')+'.</small>':'')+
    '<p>Grade and radius sample each saved segment separately. Angles describe the joins.</p>'+
    '<p>Shortest undirected path including both tracks in full. Train direction and switch access are unverified.</p>'+
    (report.fallbackCount?'<small>'+count(report.fallbackCount,'join')+' based on exact XYZ coordinates without saved node IDs.</small>':'')+
    '<div class="row wrap">'+b('traceFit','scan','Fit path','outline')+start+'</div>'
}
export function basePanel(e,s){
  if(e.rail&&s.trace)return panel('Rail trace',railReport(e,s))
  const a=analyzeDesign([e.cubics[0].map(([x,y],i)=>[x,y,e.pts[i*3+1]])],{maxGrade:e.rail?1:6})
  e.analysis=a
  panel(e.prefab||'Saved segment','<div class="mark">'+esc(e.kind)+(e.pedestrian?' · pedestrian':'')+(e.cycle?' · cycling':'')+' · saved</div>'+(['power','pipe'].includes(e.kind)?'<p>'+esc([e.voltage,e.form,e.contents].filter(Boolean).join(' · '))+'</p><p>Standalone alignment. Network capacity, flow and active service are unknown.</p>':'')+profile(a,true)+'<p>Elevation follows the saved curve. Grades and radii are sampled estimates.</p><small>'+esc(e.id)+' · nodes '+esc(e.nodes?.join(' → '))+'</small>'+(e.rail?railReport(e,s):''))
  if(e.kind==='roads')$('#inspector .mark')?.insertAdjacentHTML('afterend',b('planBlock','building-2','Plan a block along street','outline'))
}
const modes=mode=>'<label>Alignment<select id="mode">'+['ground','bridge','tunnel'].map(m=>'<option '+(m===mode?'selected':'')+'>'+m+'</option>').join('')+'</select></label>'
function endChoices(f){
  return '<fieldset class="deadEnds"><legend>Intentional dead ends</legend>'+
    ['start','end'].map(side=>'<label><input type="checkbox" name="stub" value="'+side+'"'+(f.openEnds?.includes(side)?' checked':'')+'> '+(side==='start'?'Start':'End')+'</label>').join('')+
    '<small>Keep checked ends in place when fitting the route.</small></fieldset>'
}
export function readEnds(){
  return Array.from(document.querySelectorAll('#inspector input[name="stub"]:checked'),el=>el.value)
}
export function connectionList(connections){
  return connections.map((c,i)=>{
    const state=c.intentionalStub?'stub · '+c.status:c.status
    const heading=b('junction-'+i,'scan',c.endpoint+' · '+state+' · '+c.degree+' edges','outline')
    if(!c.continuations?.length)return heading
    const rows=c.continuations.map(v=>{
      const bearing=['N','NE','E','SE','S','SW','W','NW'][Math.round(v.bearing/45)%8]
      return '<li>'+bearing+' · '+v.deflection.toFixed(1)+'° turn · '+esc(v.targetId)+'</li>'
    }).join('')
    return heading+'<ul class="railTurns">'+rows+'</ul>'+
      (c.continuationCount>c.continuations.length?'<small>First 12 of '+c.continuationCount+' shown.</small>':'')
  }).join('')+(connections.some(c=>c.continuations?.length)?
    '<small>0° runs straight ahead. Check switch geometry and travel direction in game.</small>':'')
}
export function editPanel(f,creating=false){
  panel(creating?'New '+f.kind:'Edit '+f.kind,'<label>Name<input id="name" maxlength="120" value="'+esc(f.name)+'"></label><label>Notes<textarea id="note" maxlength="6000" placeholder="What should the plan account for?">'+esc(f.note)+'</textarea></label>'+
    fields(f)+(['road','rail'].includes(f.kind)?modes(f.mode)+endChoices(f):'')+'<hr><div class="row">'+b('save','check',creating?'Save draft':'Save changes','primary')+b('cancel',null,'Cancel')+'</div>')
}
export function related(f,s){
  return f.group?s.plan.features.filter(v=>v.group?.id===f.group.id&&display(v)):[]
}
function groupPanel(f,s){
  if(!f.group)return ''
  const group=f.group,items=related(f,s),ids=JSON.stringify(group.members)
  const complete=items.length===group.members.length&&items.every((v,i)=>v.status==='review'&&
    v.group.title===group.title&&v.id===group.members[i]&&JSON.stringify(v.group.members)===ids)
  const stale=items.some(v=>v.snapshot!==s.city.id)
  const list=items.map(v=>{
    const issues=v.analysis?.issueCount||0
    const subtitle=[v.kind,v.status==='review'?null:v.status,v.snapshot!==s.city.id?'older save':null,
      issues?issues+' warnings':null,v.sourceId&&v.status==='review'?'replaces original':null].filter(Boolean)
    return '<button class="member'+(v.id===f.id?' active':'')+'" data-action="select-'+esc(v.id)+'">'+esc(v.name)+'<small>'+esc(subtitle.join(' · '))+'</small></button>'
  }).join('')
  const controls=complete?
    (stale?'<p>Recheck older items before accepting the set.</p>':'')+
    '<div class="row">'+(stale?'':b('acceptGroup',null,'Accept all '+items.length,'primary'))+
    b('declineGroup',null,'Dismiss all','outline')+'</div>':
    f.status==='review'?'<small>Set changed. Review each remaining item separately.</small>':''
  return '<section class="proposalSet"><strong>'+esc(group.title)+'</strong>'+
    (items.length>4?'<details><summary>'+items.length+' drawings in set</summary>'+list+'</details>':list)+
    b('locateGroup','scan','Show together')+
    (complete&&!stale&&f.cubics?b('groupTopology','waypoints','Check route with set','outline'):'')+controls+'</section>'
}

export function inspect(f,s){
  const review=f.status==='review',draft=f.status==='draft',route=!!f.cubics,old=f.snapshot!==s.city.id
  panel(f.name,'<div class="mark">'+f.status+' · '+f.kind+' · '+f.author+'</div>'+
    (route?profile(f.analysis,!!f.analysis?.designed):'')+
    (f.kind==='area'?b('planBlock','building-2','Plan lots','outline'):'')+
    (f.assetRef?pinDetails(f,s):'')+groupPanel(f,s)+
    (f.note?'<p style="white-space:pre-wrap">'+esc(f.note)+'</p>':'')+
    (f.transport?itinerary(f):'')+
    (old?'<div class="notice">Older save. Recheck against this map without moving your drawing.</div>'+
      b('recheck','refresh-cw','Recheck on this save','outline')+(f.snaps?.some(Boolean)?b('untie',null,'Drop ties & recheck','outline'):''):'')+
    (f.openEnds?.length?'<p>Intentional dead ends · '+f.openEnds.join(' and ')+'</p>':'')+
    (f.reason?'<h3>Design rationale</h3><p>'+esc(f.reason)+'</p>':'')+
    (review&&f.sourceId?'<p>Pink dashes show the original. Accepting archives it. Undo restores it.</p>':'')+
    (route?(f.snaps?'<small>'+f.snaps.filter(Boolean).length+' of 2 ends snapped. Confirm junctions in game.</small>':'')+(f.mode!=='ground'&&!f.design?'<p>'+f.mode+' · deck grade and clearance still need a design.</p>':''):'')+
    (route?'<label>Grade ceiling (%)<div class="row"><input id="limit" type="number" min=".05" max="30" step=".05" value="'+(f.kind==='rail'?'0.95':'6')+'">'+b('grade',null,'Check profile','outline')+'</div></label><div id="estimate"></div>':'')+
    (review||draft?'<div class="row">'+(review&&old?'':b('accept','check',review?(f.group?'Accept item':'Accept'):'Approve draft','primary'))+(review?b('decline','x',f.group?'Dismiss item':'Dismiss','outline'):'')+'</div>':'')+
    (!review&&(route||f.kind==='sketch')?'<hr><h3>Fit a proposal</h3>'+modes(f.mode)+endChoices(f)+'<label>Snap distance in metres<input id="radius" type="number" value="12" min="0" max="50"></label><div class="row">'+b('fit-road','route','Road','outline')+b('fit-rail','train-track','Rail','outline')+'</div>':'')+
    (route?'<hr>'+b('vertical','chart-spline','Edit vertical profile','outline')+'<label>Crossing clearance (m)<input id="sep" type="number" min=".1" max="200" step=".1" value="5"></label>'+b('topology','waypoints','Inspect junctions & crossings','outline')+'<div id="junctions"></div>':'')+
    (route?auditForm(f):'')+
    (f.kind==='area'?b('survey','scan','Survey this area','outline')+(!s.city.demo?siteForm():''):'')+
    '<hr><div class="row wrap">'+b('edit','spline','Edit','outline')+b('focus','scan','Locate')+b('delete','trash-2','','danger','Delete')+'</div>')
  const inspector=$('#inspector')
  if(f.assetRef){
    const pin=inspector.querySelector('.pinDetails')
    inspector.querySelector('.mark').after(pin)
    showArtwork(s)
  }else if(f.points?.length>1||route){
    inspector.querySelector('h2').insertAdjacentHTML('beforebegin',silhouette(f))
  }
}
export function gradePanel(a){
  const el=$('#estimate')
  if(!a.feasible){
    el.innerHTML='<div class="notice">At '+a.limit+'%, connecting the two ground heights requires at least '+units(a.minimumLength)+'.</div>'
    return
  }
  const heights=a.profile.flatMap(p=>[p.height,p.elevation]),low=Math.min(...heights),range=Math.max(1,Math.max(...heights)-low)
  const line=(k,color)=>'<polyline stroke="'+color+'" fill="none" stroke-width="2" points="'+a.profile.map(p=>[280*p.distance/a.length,59-52*(p[k]-low)/range].join(',')).join(' ')+'"/>'
  el.innerHTML='<h3>Grade study · '+a.limit+'%</h3><b>'+a.minPeak.toFixed(1)+' m minimum peak change</b>'+
    '<svg class="profile" viewBox="0 0 280 64" preserveAspectRatio="none">'+line('elevation','#146050')+line('height','#cf6317')+'</svg>'+
    '<small>Green ground · Orange example profile</small><div class="row">'+['cut','fill'].map(k=>a[k]?b(k,'scan',k+' '+Math.abs(a[k].delta).toFixed(1)+' m','outline'):'').join('')+'</div>'+
    '<p>Ends fixed to ground. Sampled centerline estimate excludes vertical curves, clearance and drainage.</p>'
}
