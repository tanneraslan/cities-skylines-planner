import {openBlock} from './block.mjs'
import {routeModes,startRoute,addRoutePoint,placingKnot} from '/route-drawing.mjs'
import {pinHover} from './pins.mjs'
import {memberRef,footprint,conflictingPin,pinTerrain} from '/asset-pin.mjs'
import {setupCamera} from './camera.mjs'
import {traceRail} from '/rail-trace.mjs'
import {buildScene} from '/scene.mjs'
import {navigate,zoomButtons} from './controls.mjs'
import {pointer,wheelZoom} from './canvas.mjs'
import {createSession} from '/session.mjs'
import {api,copyText,saveJson,showImage,rememberView,savedView} from './host.mjs'
import {sample,inside,featureBounds,extents} from '/spatial.mjs'
import {makeMap,moveHandle,display} from './map.mjs'
import {regionPanel,findMembers} from './explore.mjs'
import {showAudit} from './audit.mjs'
import {stopPoints,modes} from '/transit.mjs'
import {showService,readFields,renderMatches} from './services.mjs'
import {$,button,tools,toolbar,historyControls,sidebar,results,drawings,updateDialog,inspect,related,readEnds,connectionList,editPanel,basePanel,gradePanel} from './ui.mjs'
import {boundaryGesture,boundaryHit,boundaryProblem,boundaryTarget,mapHint} from './lot-drawing.mjs'
import {pinBearing,pinDrag} from './pin-picking.mjs'
import {contains as ringContains} from '/records.mjs'
const canvas=$('#map')
const s={selection:null,buffer:null,base:null,tab:'Layers',tool:'pan',ink:[],filter:'',query:'',asset:'',layers:{roads:true,rails:true,walk:false,cycle:false,power:false,pipe:false,districts:false,zoneGrid:false,zoneSnap:true,zoning:false,zone_residential:true,zone_commercial:true,zone_office:true,zone_industrial:true,zone_other:true,waterways:false,water:true,relief:true,contours:false,names:true,draft:true,review:true,accepted:true,legacy:false,former:false},opacity:1}
const map=makeMap(canvas,s)
const camera=setupCamera(s,map,{remember,toast})
Object.assign(s.layers,{lines:true,stops:true,reach:false,cargo:false,tracks:false,facilities:true,lots:true})
const hover=pinHover(s,map)
s.clearHover=hover.clear
s.layers.buildings=true
let busy=false,timer,drag=null,preset=null,loading=false
function toast(message,ms=4300){
  clearTimeout(timer);$('#toast').textContent=message;$('#toast').hidden=false
  timer=setTimeout(()=>$('#toast').hidden=true,ms)
}
const plugins=await api('extensions').catch(()=>({}))
const session=createSession(api)
const watchToggle=$('#watchToggle')
let changingWatch=false,watchGeneration=0
watchToggle.onclick=async()=>{
  if(changingWatch||!s.watch)return
  changingWatch=true
  watchGeneration++
  watchToggle.disabled=true
  try{
    s.watch=await session.pauseWatch(!s.watch.paused)
    toast(s.watch.paused?'Pausing imports for all tabs. Game autosaves continue.':'Checking for a newer save.')
  }catch(error){toast(error.message)}
  finally{
    changingWatch=false
    watchGeneration++
    sync()
    poll()
  }
}
function sync(message){
  const labels={watching:'Watching saves',waiting:'Waiting for save',pausing:'Pausing imports…',paused:'Imports paused'}
  $('#sync').textContent=message||labels[s.watch?.status]||(s.city.demo?'Demo city':'Local snapshot')
  $('#sync').classList.toggle('warn',!!message||!!s.watch?.paused)
  watchToggle.hidden=!s.watch
  watchToggle.disabled=changingWatch
  watchToggle.classList.toggle('paused',!!s.watch?.paused)
  watchToggle.title=$('#watchHelp').textContent
  watchToggle.textContent=s.watch?.paused?'Resume save imports':'Pause save imports'
}
function key(){return 'planner.views.1.'+s.city.cityName+'.'+s.city.bounds.maxX}
function remember(){
  if(!s.city)return
  const layers=s.blockPick?{...s.layers,zoneGrid:s.blockPick.savedGrid()}:s.layers
  rememberView(key(),{cam:map.cam,layers,opacity:s.opacity})
}
function selected(){return s.plan.features.find(f=>f.id===s.selection&&display(f))}
function refresh(){
  toolbar(s);sidebar(s);map.redraw()
  const f=selected()
  if(s.buffer)editPanel(s.buffer,!s.buffer.id)
  else if(f)inspect(f,s)
  else if(s.group||s.route||s.place)showService(s)
  else if(s.base)basePanel(s.base,s)
  else $('#inspector').hidden=true
}
function reveal(f){
  if(f.assetRef)s.layers.buildings=true
  s.layers[f.status]=true
  if(f.author==='legacy')s.layers[f.category==='former'?'former':'legacy']=true
  if(f.transport){s.layers.lines=true;s.layers['type_'+f.transport.type]=true;if(f.transport.cargo)s.layers.cargo=true;s.isolate=null}
  if(f.service){s.layers.facilities=true;s.layers['svc_'+f.service]=true}
}
function choose(id,locate=false){
  s.areaCursor=s.boundaryFeedback=null
  hover.clear()
  s.alignment=s.routePreview=null
  s.routeRedo=[]
  s.gridHit=null
  s.vertical=null
  $('#vertical').hidden=true
  $('#vertical').replaceChildren()
  $('#vertical').oninput=$('#vertical').onclick=null
  s.railPick=false;s.trace=s.railConnections=null
  s.group=s.route=s.place=s.siteOutline=s.matches=s.topo=s.audit=s.region=null
  s.ink=[];s.tool='pan';s.selection=id;s.base=null;s.buffer=null;preset=null
  const f=selected()
  if(f){
    reveal(f)
    if(locate){
      if(innerWidth<721)document.body.classList.add('fold')
      const source=f.status==='review'&&s.plan.features.find(a=>a.id===f.sourceId)
      const [x,y,a,b]=featureBounds(f),[r,t,u,v]=source?featureBounds(source):featureBounds(f)
      map.fit([Math.min(x,r),Math.min(y,t),Math.max(a,u),Math.max(b,v)],1.6,true)
    }
  }
  refresh()
}
function fitPins(groupId){
  const pins=s.plan.features.filter(f=>display(f)&&f.assetRef&&(!groupId||f.group?.id===groupId))
  if(!pins.length)return toast('No active building pins in this study.')
  pins.forEach(reveal)
  if(s.orbiting)s.projection.revealPlans()
  choose(null)
  if(innerWidth<721)document.body.classList.add('fold')
  const pad=Math.max(1.28,1/(1-Math.min(.55,184/canvas.clientHeight)))
  map.fit(extents(pins.flatMap(f=>footprint(f)??f.points)),pad)
  if(s.orbiting)s.projection.framePins(pins)
}
async function openCity(){
  loading=true
  try{
    const {city,plan,views}=await session.open()
    s.blockPick?.close()
    s.parkedLots?.close()
    s.closeMemberArt?.()
    hover.reset()
    remember()
    Object.assign(s,{city,plan,views,comparison:null,isolate:null,members:null,inventory:null,query:'',filter:''})
    map.init()
    const stored=savedView(key())
    if(stored){Object.assign(map.cam,stored.cam);Object.assign(s.layers,stored.layers);s.opacity=stored.opacity}
    else map.fit(s.views[1][1],1.1)
    $('#city').textContent=city.cityName;document.title=city.cityName+' · City Planner'
    $('#sync').title=city.createdAt?'Snapshot created '+new Date(city.createdAt).toLocaleString():'Synthetic example'
    sync();choose(null)
  }finally{loading=false}
}
async function poll(){
  if(loading||busy||drag||$('#handoff').open||$('#updates').open)return
  try{
    if(!s.city)return await openCity()
    const generation=watchGeneration
    const {revision,snapshot,watch,inventoryStamp}=await session.status()
    hover.inventory(inventoryStamp)
    if(!changingWatch&&generation===watchGeneration)s.watch=watch
    if(loading||busy||drag||$('#handoff').open||$('#updates').open)return
    if(snapshot!==s.city.id||revision!==s.plan.revision){
      if(s.ink.length||s.buffer||s.vertical){sync('Update waiting');return}
      if(snapshot!==s.city.id){await openCity();toast('Loaded the new save.');return}
      const prev=s.plan,newPlan=await session.drawings(s.city)
      if(prev!==s.plan||busy||s.buffer||s.ink.length||s.vertical||newPlan.snapshot!==s.city.id)return
      s.audit=s.topo=s.region=null
      hover.clear();s.plan=newPlan
      const newReview=s.plan.features.some(f=>f.status==='review'&&!prev.features.some(a=>a.id===f.id))
      if(newReview)toast('New proposal. Open Plans to review it.')
      if(s.tab==='Assets'||document.activeElement===$('#filter')){
        if(selected())inspect(selected(),s);else if(!s.base)$('#inspector').hidden=true
        if(s.tab==='Plans')drawings(s)
        map.redraw()
      }else refresh()
    }
    sync()
  }catch(e){sync('Reconnecting');if(!s.city)toast(e.message)}
}
async function send(action){
  if(busy)return
  busy=true
  try{
    s.plan=await session.commit(s.plan,action)
    choose(s.plan.focus);sync()
    if(action.op==='refreshReviews')toast('Refreshed '+action.ids.length+' proposals. All remain in review. Undo restores the earlier checks.')
    if(action.op==='import'){
      if(action.document.type==='cheboygan-plan'){s.layers.legacy=true;refresh()}
      toast('Imported new features. Open Plans to see the list.')
    }
    return true
  }catch(e){toast(e.message,6200);return false}
  finally{busy=false}
}
function switchTool(tool){
  if(s.buffer||s.ink.length)return toast('Finish this drawing or press Esc to cancel.')
  s.blockPick?.pause()
  choose(null);s.tool=tool;toolbar(s)
  if(tool==='road'||tool==='rail'){
    s.routeMode='straight'
    setAlignment(startRoute())
  }
  if(innerWidth<721)document.body.classList.add('fold')
}
function setAlignment(draft,history=false){
  if(!history&&draft!==s.alignment)s.routeRedo=[]
  s.alignment=draft;s.ink=draft.points
  s.routePreview=null
  toolbar(s);map.redraw()
}
function routeStep(pixel,raw,event){
  const draft=s.alignment
  const target=!event.altKey&&placingKnot(draft,s.routeMode)&&map.routeSnap(pixel,raw)
  const snap=target?.point
  const point=snap||raw
  try{
    const next=addRoutePoint(draft,s.routeMode,point,q=>inside(s.city,q))
    return {next,point,snap,warning:target?.warning}
  }catch(err){return {point,error:err.message}}
}
function finish(){
  if(s.buffer||s.tool==='pan')return
  if(s.tool==='measure'){choose(null);return}
  if(s.alignment?.handles.length)return toast('Set the end of the curve or undo the last handle.')
  if(s.ink.length<(s.tool==='area'?3:s.tool==='pin'?1:2))return toast('Add more points first.')
  if(s.tool==='area'){
    const problem=boundaryProblem(s.ink)
    if(problem)return toast(problem)
    s.areaCursor=null
  }
  s.buffer={assetRef:preset?.assetRef,kind:s.tool,points:s.ink,name:preset?.name||tools[s.tool][1]+' '+(s.plan.features.length+1),note:preset?.note||'',mode:'ground'}
  if(s.alignment){
    s.buffer.cubics=structuredClone(s.alignment.cubics)
    s.ink=[];s.alignment=s.routePreview=null;s.routeRedo=[]
  }
  refresh();$('#name').focus();$('#name').select()
}
function save(){
  const f=s.buffer,common={name:$('#name').value,note:$('#note').value,mode:$('#mode')?.value||'ground',...readFields(f)}
  if(['road','rail'].includes(f.kind))common.openEnds=readEnds()
  if(f.assetRef?.frontageOffsetM&&common.note===f.note&&(!f.id||
      JSON.stringify(f.assetRef.frontageOffsetM)!==JSON.stringify(selected().assetRef?.frontageOffsetM))){
    const angle=Math.round(pinBearing(f.assetRef)*100)/100%360
    common.note=common.note.replace(/Proposed frontage [\d.]+° clockwise from north\./,
      'Proposed frontage '+angle+'° clockwise from north.')
  }
  if(!f.id)return send({op:'create',assetRef:f.assetRef,kind:f.kind,points:f.points,cubics:f.cubics,...common})
  const shape=f.cubics?'cubics':'points',delta=JSON.stringify(f[shape])===JSON.stringify(selected()[shape])?{}:{[shape]:f[shape]}
  if(f.kind==='area'&&delta.points){
    const problem=boundaryProblem(delta.points)
    if(problem)return toast(problem)
  }
  if(f.assetRef?.lotCells&&JSON.stringify(f.assetRef.frontageOffsetM)!==JSON.stringify(selected().assetRef?.frontageOffsetM)){
    delta.assetRef=f.assetRef
    delta.points=f.points
  }
  return send({op:'edit',id:f.id,...common,...delta})
}
function download(doc){saveJson(s.city.cityName.replace(/[^a-z0-9]+/gi,'-')+'.plan.json',doc)}
async function handle(action){
  if(!s.city||busy||loading)return
  const f=selected(),[type,key,j]=action.split('-')
  if(s.blockPick&&action==='drawLots')return s.blockPick.pause()
  if(s.blockPick&&action==='planBlock')return
  if(s.blockPick&&(type==='undo'||type==='redo'))return s.blockPick.history(type==='redo')
  if(s.blockPick&&['tool','select','cancel'].includes(type))s.blockPick.pause()
  if(s.parkedLots&&action==='drawLots')return s.parkedLots.resume()
  if(s.parkedLots&&action==='planBlock')return toast('Resume Lots and close the current study before starting another.')
  hover.clear()
  if(action==='planBlock'||action==='drawLots'){
    if(!s.ink.length&&!s.buffer&&!s.vertical&&s.tool!=='pan')switchTool('pan')
    return openBlock(s,action==='drawLots'?null:f||s.base,{map,choose,send,toast,refresh,unsquare:plugins.unsquare,updateHistory:()=>historyControls(s)})
  }
  if(action==='fitPins'){
    if(s.buffer||s.vertical||s.ink.length)return toast('Finish your drawing first.')
    return fitPins()
  }
  if(f?.assetRef&&action==='copyAsset'){
    const a=f.assetRef
    await copyText(JSON.stringify({packageId:a.packageId,version:a.version,assetId:a.assetId}))
    return toast('Copied package, version and member IDs.')
  }
  if(type==='updates'){
    if(s.buffer||s.vertical||s.ink.length)return toast('Finish the drawing before checking proposals.')
    const request=s.updatesRequest=Symbol()
    const data=await api('review-updates?offset='+Number(key))
    if(request!==s.updatesRequest||s.buffer||s.vertical||s.ink.length||s.tab!=='Plans')return
    if(data.snapshot!==s.city.id||data.revision!==s.plan.revision||!data.items.length){
      $('#updates').close();return toast('Map changed. Check the latest proposals again.')
    }
    s.updates=data
    updateDialog(data);return
  }
  if(action==='applyUpdates'){
    const ids=Array.from(document.querySelectorAll('#updateList input:checked'),input=>input.value)
    $('#updates').close()
    if(s.updates.snapshot!==s.city.id||s.updates.revision!==s.plan.revision)return toast('Map changed. Preview again.')
    if(ids.length)return send({op:'refreshReviews',ids})
    return
  }
  if(action==='packages'||action==='byBuilding'){s.byBuilding=action==='byBuilding';sidebar(s);return}
  if(type==='members')return findMembers(s,api,Number(key))
  if(type==='memberPin'){
    if(s.buffer||s.ink.length||s.vertical)return toast('Finish the current drawing first.')
    const a=s.members.matches[Number(key)]
    switchTool('pin')
    const label=a.facets?.displayName||a.name
    preset={assetRef:memberRef(a),name:label.slice(0,120),note:a.packageName+' · '+a.packageId+(a.lotCells?' · '+a.lotCells.width+' × '+a.lotCells.depth+' cells':'')+(label!==a.name?' · '+a.name:'')+'. Confirm placement and access in game.'}
    return
  }
  if(action==='surveyView'||action==='survey'){
    if(s.ink.length||s.buffer||s.vertical)return toast('Finish the drawing before surveying.')
    const v=action==='surveyView',bounds=s.city.bounds
    const [x,y,r,t]=map.viewBounds()
    const bbox=[Math.max(bounds.minX,x),Math.max(-bounds.maxZ,y),Math.min(bounds.maxX,r),Math.min(-bounds.minZ,t)]
    const data=await api('region?'+new URLSearchParams(v?{bbox:bbox.join(',')}:{id:f.id}))
    if(data.snapshot!==s.city.id||data.revision!==s.plan.revision||s.buffer||s.vertical||s.ink.length||selected()!==f)return toast('Map changed. Try the survey again.')
    if(v)choose(null)
    s.region=data
    regionPanel(data,v?'Visible area':f.name);map.redraw();return
  }
  if(action==='surveyFit'&&s.region)return map.fit(s.region.bounds,1.4,true)
  if(type==='surveyPoint'&&s.region){
    const [x,y]=s.region.access[key]?.point??s.region.terrain[key]
    map.fit([x-140,y-140,x+140,y+140],1.25,true);return
  }
  if(action==='agent'){
    if(s.buffer||s.vertical||s.ink.length)return toast('Finish or cancel your drawing before sharing the map.')
    const {openHandoff}=await import('./handoff.mjs')
    return openHandoff(s,map,canvas,api)
  }
  if(action==='export'){
    const doc={format:'city-plan/1',city:s.plan.city,bounds:s.city.bounds,revision:s.plan.revision,snapshot:s.city.id,features:s.plan.features}
    if(s.buffer||s.ink.length)doc.unfinished={...(s.buffer||{kind:s.tool,points:s.ink,cubics:s.alignment?.cubics}),name:$('#name')?.value,note:$('#note')?.value}
    download(doc);return
  }
  if(action==='cancel'||action==='close'){choose(s.vertical?.feature.id||s.buffer?.id);return}
  if(action==='keepProfile'&&s.vertical?.valid){
    const {design,mode}=s.vertical
    if(f.status==='accepted')return send({op:'propose',sourceId:f.id,name:f.name,note:f.note,kind:f.kind,mode,design,reason:'Vertical profile revision using the existing horizontal alignment.'})
    return send({op:'edit',id:f.id,name:f.name,note:f.note,mode,design})
  }
  if(s.vertical)return toast('Save or cancel the vertical profile first.')
  if(action==='save')return save()
  if(navigate(map,s.views,action)){remember();return}
  if(type==='layer'&&key==='zoneGrid'&&s.blockPick)return s.blockPick.cellToggle(!s.layers.zoneGrid)
  if(type==='layer'&&(key==='zoneGrid'||key==='zoneSnap'))s.gridHit=null
  if(type==='layer'){s.layers[key]=!s.layers[key];if(key==='rails'&&!s.layers.rails&&(s.railPick||s.trace))choose(null);sidebar(s);if(['water','contours','relief'].includes(key))map.relief();else map.redraw();remember();return}
  if(type==='tab'){s.tab=key;sidebar(s);return}
  if(action==='reference')return $('#reference').click()
  if(action==='uncompare'){s.comparison=null;sidebar(s);map.redraw();return}
  if(action==='difference'&&s.comparison?.differences.length){
    const a=s.comparison
    a.index=(a.index+1)%a.differences.length
    const d=a.differences[a.index]
    map.fit(d.bounds,1.9,!!selected());sidebar(s)
    return toast((a.index+1)+' / '+a.differences.length+' · '+d.kind+' · '+(d.side==='save'?'current save':'archive'))
  }
  if(action==='mapview')return $('#mapview').click()
  if(action==='unload'){
    s.city.transit=s.city.observedTransit;s.isolate=null;choose(null);return
  }
  if(type==='page')return search(Number(key))
  if(s.buffer)return toast('Save or cancel your current changes first.')
  if(action==='finish')return finish()
  if(s.alignment&&type==='curve'&&Object.hasOwn(routeModes,key)){
    if(key===s.routeMode)return
    let draft=s.alignment
    while(draft.handles.length)draft=draft.previous
    s.routeMode=key
    return setAlignment(draft)
  }
  if(s.alignment&&action==='redo'){
    const next=s.routeRedo.pop()
    if(next){
      s.routeMode=next.mode??s.routeMode
      setAlignment(next,true)
    }
    return
  }
  if(s.alignment&&(action==='back'||action==='undo')){
    if(s.alignment.previous){
      s.routeRedo.push(s.alignment)
      s.routeMode=s.alignment.mode??s.routeMode
      setAlignment(s.alignment.previous,true)
    }
    return
  }
  if(action==='back'||s.tool==='area'&&action==='undo'){s.ink.pop();toolbar(s);map.redraw();return}
  if(s.ink.length)return toast('Finish the drawing or press Esc.')
  if(type==='tool')return switchTool(key)
  if(action==='import')return $('#file').click()
  if(action==='overlay'){
    const {exportOverlay}=await import('./overlay.mjs')
    return exportOverlay(buildScene(s.city,s.plan))
  }
  if(type==='select')return choose(action.slice(7),true)
  if(type==='route'){
    const route=s.city.transit.find(v=>v.id===action.slice(6))
    if(!route)return
    choose(null);s.route=route;s.layers.lines=true;s.layers['type_'+route.transport.type]=true
    if(route.transport.cargo)s.layers.cargo=true
    s.isolate=null;map.fit(featureBounds(route),1.4,true);refresh();return
  }
  if(type==='station'){
    const [x,y]=stopPoints(f||s.route)[Number(key)].point
    map.fit([x-230,y-230,x+230,y+230],1.35,true);return
  }
  if(action==='isolate'||action==='showall'){
    s.isolate=action==='isolate'?(f||s.route).id:null
    s.layers.lines=true;sidebar(s);map.redraw();return
  }
  if(type==='auditIssue'||type==='span'){
    const q=(type==='span'?s.audit.spans:s.audit.issues)[Number(key)]
    const [x,y,r,t]=extents(type==='span'?[q.from,q.to]:[q.point])
    map.fit([x-50,y-50,r+50,t+50],1.45,true);return
  }
  if(action==='traceStart'||action==='traceFrom'){
    if(action==='traceStart')choose(null)
    s.layers.rails=true;s.trace=null;s.railPick=true
    if(innerWidth<721)document.body.classList.add('fold')
    refresh();return
  }
  if(action==='traceFit'){map.fit(s.trace.bounds,1.45,true);return}
  if(['traceTurn','traceGrade','traceRadius'].includes(action)){
    const entry=s.trace[{traceTurn:'largestTurn',traceGrade:'steepest',traceRadius:'tightest'}[action]]
    const [x,y]=entry.point
    map.fit([x-135,y-135,x+135,y+135],1.35,true);return
  }
  if(action==='topology'||action==='groupTopology'){
    const request=s.topologyRequest=Symbol()
    const a=await api('topology?id='+encodeURIComponent(f.id)+'&clearance='+encodeURIComponent($('#sep').value)+(action==='groupTopology'?'&includeGroup=1':''))
    if(request!==s.topologyRequest)return
    if(s.selection!==f.id||s.buffer||a.revision!==s.plan.revision||a.snapshot!==s.city.id)return toast('Plan changed. Inspect again.')
    s.topo=a
    const el=$('#junctions')
    if(a.scenario)related(f,s).forEach(reveal)
    el.innerHTML='<h3>'+(a.scenario?'With all '+a.scenario.members.length+' items':'Individual route')+'</h3><p>'+a.summary.components+' components in combined network · '+a.summary.tees+' split junctions</p>'+
      connectionList(a.connections)+
      a.issues.map(q=>button('junction-'+a.connections.findIndex(c=>c.endpoint===q.endpoint),null,q.message,'notice')).join('')
    const {total,crossings}=a.intersections
    el.innerHTML+='<h3>Interior crossings · '+total+'</h3>'+
      (total?'<small>Approximate centerline separation. Check structure depth and vehicle clearance.</small>':'')+
      crossings.map((c,i)=>button('crossing-'+i,'scan',Math.round(c.distance)+' m · '+c.status+' · '+(c.separation==null?'unknown':c.separation.toFixed(2)+' m'),c.status==='separated'?'outline':'notice',c.message)).join('')+
      (total>crossings.length?'<small>First '+crossings.length+' shown.</small>':'')
    map.redraw();el.scrollIntoView({block:'start'});return
  }
  if(type==='crossing'){
    const c=s.topo.intersections.crossings[Number(key)],[x,y]=c.point
    map.fit([x-130,y-130,x+130,y+130],1.4,true);toast(c.message);return
  }
  if(type==='junction'){
    const [x,y]=(s.railConnections??s.topo.connections)[Number(key)].point
    map.fit([x-125,y-125,x+125,y+125],1.4,true);return
  }
  if(type==='preview'||type==='reserve'){
    const m=s.matches.matches[Number(key)]
    if(type==='preview'){s.siteOutline=m.outline;map.fit(extents(m.outline),1.6,true);map.redraw();return}
    return send({op:'create',name:m.name.slice(0,120),kind:'pin',points:[m.center],note:m.packageName+' · '+m.packageId+' · '+m.lotMetres.width+' × '+m.lotMetres.depth+' m · '+m.rotationDegrees+'° · Verify in game. '+m.issues.join(', ')})
  }
  if(action==='review'){s.tab='Plans';s.filter='';choose(s.plan.features.find(v=>v.status==='review')?.id,true);return}
  if(action==='locateGroup'){
    const items=related(f,s)
    items.forEach(reveal)
    map.fit(extents(items.flatMap(item=>{
      const [x,y,r,t]=featureBounds(item)
      return [[x,y],[r,t]]
    })),1.45,true)
    refresh();return
  }
  if(action==='acceptGroup'||action==='declineGroup'){
    const items=related(f,s)
    const accepting=action==='acceptGroup'
    const replaced=items.filter(v=>v.sourceId).length
    const extra=accepting&&replaced?' This archives '+replaced+' original(s) and dismisses competing proposals.':''
    if(!confirm((accepting?'Accept':'Dismiss')+' all '+items.length+' items in “'+f.group.title+'”?'+extra+' Undo restores the whole set.'))return
    return send({op:action,id:f.id,members:items.map(v=>v.id)})
  }
  if(action==='focus')return choose(f.id,true)
  if(action==='vertical'){
    const {openProfile}=await import('./vertical.mjs')
    if(f&&selected()===f)openProfile(s,f,map)
    return
  }
  if(action==='grade'){
    const a=await api('grade?id='+encodeURIComponent(f.id)+'&limit='+encodeURIComponent($('#limit').value))
    if(s.selection!==f.id||s.buffer||a.revision!==s.plan.revision||a.snapshot!==s.city.id)return toast('Map changed. Try the check again.')
    s.grade=a;gradePanel(a);return
  }
  if(action==='cut'||action==='fill'){
    const [x,y]=s.grade[action].point
    map.fit([x-210,y-210,x+210,y+210],1.35,true);return
  }
  if(type==='issue'){
    const [x,y]=(f||s.base).analysis.issues[key].point
    map.fit([x-100,y-100,x+100,y+100],1.5,true);return
  }
  if(action==='recheck'||action==='untie'){
    if(action==='untie'&&!confirm('Remove all explicit endpoint ties and recheck this drawing? The route shape stays fixed. Inspect both ends before accepting.'))return
    return send({op:'recheck',id:f.id,dropTies:action==='untie'})
  }
  if(action==='edit'){s.buffer=structuredClone(f);refresh();return}
  if(action==='undo'||action==='redo')return send({op:action})
  if(['accept','delete','decline'].includes(action))return send({op:action,id:f.id})
  if(type==='fit'){
    const radius=Number($('#radius').value)
    return send({op:'propose',sourceId:f.id,name:f.name+' · '+key,note:f.note,kind:key,mode:$('#mode').value,openEnds:readEnds(),radius,reason:'Cubic fit to the original drawing. Endpoint search radius '+radius+' m. Review both junctions and the ground profile.'})
  }
  if(type==='cover'){
    const p=s.inventory.packages[key],img=new Image()
    img.alt=p.name+' package artwork'
    showImage(img,await api('cover?id='+encodeURIComponent(p.id)))
    $('#cover'+key)?.replaceChildren(img);return
  }
  if(type==='asset'){
    const p=s.inventory.packages[key],a=p.assets[j]
    switchTool('pin');preset={assetRef:memberRef(a,p),name:a.name.slice(0,120),note:p.name+' · '+p.id+' · '+p.status+(a.lotCells?' · '+a.lotCells.width+' × '+a.lotCells.depth+' cells':'')+'. Verify in-game availability and access.'}
  }
}
function run(p){Promise.resolve(p).catch(e=>toast(e.message))}
document.addEventListener('click',e=>{
  const b=e.target.closest('[data-action]')
  if(b)run(handle(b.dataset.action))
})
$('#updates').onclose=()=>{s.updatesRequest=null}
$('#toggle').onclick=()=>document.body.classList.toggle('fold')
$('#commands').innerHTML=button('undo','undo-2','','','Undo')+button('redo','redo-2','','','Redo')+button('agent','message-square','Agent view')+button('import','upload','Import')+button('export','download','Export')+button('overlay','layers','Overlay','', 'Export accepted plans as transparent PNG')
$('#zoom').innerHTML=zoomButtons
$('#contents').oninput=e=>{
  if(e.target.id==='opacity'){hover.clear();s.opacity=Number(e.target.value);map.redraw();remember()}
  if(e.target.id==='filter'){s.filter=e.target.value;drawings(s)}
}
$('#contents').onsubmit=e=>{e.preventDefault();run(e.target.id==='memberSearch'?findMembers(s,api):search())}
$('#inspector').onchange=e=>{if(e.target.id==='vehicle')$('#routeColor').value=modes[e.target.value][1]}
$('#inspector').onsubmit=async e=>{
  e.preventDefault()
  if(e.target.id==='auditForm'){
    const id=s.selection,box=$('#auditResults'),data=Object.fromEntries(new FormData(e.target))
    const halfWidth=Number(data.width)/2
    delete data.width
    box.textContent='Sampling the shoreline…'
    const request=s.auditRequest=Symbol()
    try{
      const a=await api('corridor?'+new URLSearchParams({...data,id,halfWidth}))
      if(s.auditRequest!==request||!box.isConnected||id!==s.selection||s.buffer||s.plan.revision!==a.revision||s.city.id!==a.snapshot)return
      s.audit=a;showAudit(a);map.redraw()
    }catch(err){if(s.auditRequest===request)box.textContent=err.message}
    return
  }
  if(e.target.id!=='siteForm')return
  const box=$('#siteResults'),id=s.selection
  box.textContent='Checking local lots…'
  const q=new URLSearchParams({id,q:$('#siteQuery').value,asset:$('#member').value,access:$('#access').value})
  try{
    const a=await api('sites?'+q)
    if(id!==s.selection||!box.isConnected||a.revision!==s.plan.revision||a.snapshot!==s.city.id)return
    s.matches=a;renderMatches(a,box);box.scrollIntoView({block:'nearest'})
  }catch(e){box.textContent=e.message}
}
async function search(offset=0){
  if(s.searching)return
  const query=s.query=$('#query').value.trim()
  s.asset=$('#asset').value.trim()
  s.inventory=null;s.searching=true;results(s)
  try{const data=await api('inventory?detail=1&q='+encodeURIComponent(query)+'&asset='+encodeURIComponent(s.asset)+'&offset='+offset);if(s.query===query)s.inventory=data}
  catch(e){s.error=e.message}
  finally{s.searching=false;results(s)}
}
$('#file').onchange=async e=>{
  const file=e.target.files[0];e.target.value=''
  if(!file)return
  try{
    if(file.size>15000000)throw Error('Choose a JSON plan smaller than 15 MB.')
    await send({op:'import',document:JSON.parse(await file.text())})
  }catch(e){toast(e.message)}
}
$('#reference').onchange=async e=>{
  const file=e.target.files[0],city=s.city;e.target.value=''
  if(!file)return
  try{
    const [{readNetworkReference},{compareNetworks}]=await Promise.all([import('./mapview.mjs'),import('/comparison.mjs')])
    const reference=await readNetworkReference(file,city)
    if(s.city!==city||s.buffer||s.vertical||s.ink.length)throw Error('Finish your drawing or reload the reference after the map change.')
    s.comparison=compareNetworks(city,reference)
    sidebar(s);map.redraw()
    $('#comparison')?.scrollIntoView({block:'nearest'})
  }catch(error){toast(error.message,6500)}
}
$('#mapview').onchange=async e=>{
  const file=e.target.files[0],current=s.city;e.target.value=''
  if(!file)return
  try{
    const {readMapView}=await import('./mapview.mjs')
    const {lines,warnings}=await readMapView(file,current)
    if(current!==s.city||s.ink.length||s.buffer)throw Error('The map changed. Reopen the export when ready.')
    if(!lines.length)throw Error(warnings[0]||'No supported transit geometry in the export.')
    s.city.transit=lines;s.isolate=null;s.layers.lines=true;choose(null)
    toast('Loaded '+lines.length+' exported lines for this view. '+warnings.slice(0,2).join(' '),7000)
  }catch(error){toast(error.message)}
}
const pos=e=>pointer(canvas,e)
canvas.oncontextmenu=e=>e.preventDefault()
wheelZoom(canvas,map,remember)
function gridTarget(q,e){
  if(!e.altKey&&!s.buffer&&(s.blockPick?.drawing||s.blockPick&&!s.blockPick.site&&!s.blockPick.end||s.layers.zoneGrid&&s.tool!=='pan'&&s.tool!=='sketch')){
    const snap=s.blockPick?s.blockPick.snap:s.layers.zoneGrid&&s.layers.zoneSnap
    const cell=snap&&map.cellPoint(q)
    if(cell&&inside(s.city,cell))return cell
  }
}
function clearGridHit(){
  if(s.gridHit){s.gridHit=null;map.redrawDraft()}
}
const hint=document.createElement('div')
hint.className='map-hint';hint.hidden=true;document.body.append(hint)
let hintTimer
function clearHint(){clearTimeout(hintTimer);hint.hidden=true}
function inspectPoint(e,p,raw){
  clearHint()
  if(s.blockPick?.facing)return
  if(e.pointerType==='touch'||busy)return
  const {clientX:x,clientY:y}=e
  hintTimer=setTimeout(()=>{
    if(!s.city||drag||busy)return
    const control=s.blockPick?.lotControl?.(p)||map.hitPin(p,true)
    const text=control?(control.rotate?'Drag to turn · Shift for 15° steps':'Drag to move · Shift to slide along frontage'):mapHint(s,map,p,raw,ringContains)
    if(!text)return
    hint.textContent=text;hint.hidden=false
    hint.style.left=Math.max(6,Math.min(innerWidth-hint.offsetWidth-6,x+16))+'px'
    hint.style.top=(y+hint.offsetHeight+24>innerHeight?y-hint.offsetHeight-12:y+16)+'px'
  },160)
}
function clearPreview(){
  if(s.blockPick?.cursor){s.blockPick.cursor=null;map.redrawDraft()}
  if(s.routePreview||s.areaCursor){s.routePreview=s.areaCursor=null;map.redraw()}
}
canvas.onpointerleave=()=>{hover.clear();clearGridHit();clearHint();clearPreview()}
canvas.addEventListener('wheel',()=>{clearGridHit();clearHint();clearPreview()})
window.addEventListener('blur',clearHint)
document.addEventListener('keydown',clearHint)
// Direct manipulation is a preview in the existing editor. A save creates
// one undo step, even after several independent moves and rotations.
function beginPinDrag(control,p){
  const previous=s.buffer,original=control.item.pin,pose=pinDrag(control,p,map.world)
  const {points,assetRef}=original
  let preview=null
  return {
    move(pixel,shift){
      if(!preview&&Math.hypot(pixel[0]-p[0],pixel[1]-p[1])<4)return
      const next=pose(pixel,shift)
      if(!next)return
      if(!footprint(next).every(q=>inside(s.city,q))){
        s.pinDelta='Outside map';map.redraw();return
      }
      if(!preview){
        if(s.buffer!==previous||(!previous&&selected()!==original))return
        preview=s.buffer=previous??structuredClone(original)
        if(!previous)refresh()
      }
      if(s.buffer!==preview)return
      preview.points=next.points;preview.assetRef=next.assetRef
      s.pinDelta=next.label
      map.redraw()
    },
    end(cancel=false){
      s.pinDelta=null
      if(cancel&&preview&&s.buffer===preview){
        s.buffer=previous
        if(previous)Object.assign(previous,{points,assetRef})
        else refresh()
      }else if(preview&&s.buffer===preview){
        const conflict=conflictingPin(preview,s.plan.features)
        if(conflict)toast('Overlaps the planned lot for '+conflict.name+'. Check the position before saving.')
        else if(pinTerrain(s.city,preview)?.wet)toast('Water under the proposed lot. Check its position before saving.')
      }
      map.redraw()
    }
  }
}
canvas.onpointerdown=e=>{
  hover.clear();clearHint()
  clearPreview()
  clearGridHit()
  if(!s.city||busy||drag)return
  const p=pos(e),q=map.world(p),pan=e.button!==0||e.shiftKey&&!s.blockPick?.report
  canvas.setPointerCapture(e.pointerId)
  drag={id:e.pointerId,start:p,last:p,handle:!pan&&s.buffer?map.handle(p):null,pan}
  const primary=e.button===0&&!e.ctrlKey&&!e.metaKey
  const lot=primary&&s.blockPick?.lotControl?.(p)
  if(lot){drag.pin=s.blockPick.dragLot(lot,p,e.shiftKey);return}
  const control=primary&&map.hitPin(p,true)
  if(control){drag.pin=beginPinDrag(control,p);return}
  if(!e.shiftKey)drag.boundary=boundaryGesture(s,map,p,e.button,{
    inside:v=>inside(s.city,v),notify:toast,
    update:()=>{
      if(s.blockPick)s.blockPick.boundaryChanged()
      else{if(!s.buffer)toolbar(s);map.redraw()}
    }
  })
  if(!pan&&s.blockPick?.brushStart(q))drag.lasso=true
  if(!s.buffer&&!pan&&s.tool==='sketch'&&inside(s.city,q)){s.ink=[q];drag.draw=true}
}
canvas.onpointermove=e=>{
  if(!s.city)return
  const p=pos(e),raw=map.world(p),hit=!drag&&gridTarget(raw,e)
  if(hit!==s.gridHit&&(hit||s.gridHit)){s.gridHit=hit;map.redrawDraft()}
  const q=hit||raw,ground=sample(s.city,'terrain',...q),depth=sample(s.city,'water',...q)
  $('#coordinates').textContent=ground==null?'Outside city':'X '+Math.round(q[0])+'  Z '+Math.round(-q[1])+'   ·   '+ground.toFixed(1)+' m'+(depth>.1?'   ·   '+depth.toFixed(1)+' m water':'')
  if(!drag&&!s.blockPick&&s.tool==='pan'&&!s.buffer&&!s.vertical&&!s.railPick&&!busy&&e.pointerType!=='touch')hover.move(p)
  if(!drag&&s.alignment){s.routePreview=routeStep(p,q,e);map.redraw()}
  else if(!drag){
    const points=boundaryTarget(s)
    if(points?.length&&!s.buffer){
      const cursor=inside(s.city,q)&&!boundaryHit(points,p,map.screen)?q:null
      if(s.blockPick)s.blockPick.move(cursor)
      else{s.areaCursor=cursor;map.redraw()}
    }
    inspectPoint(e,p,raw)
  }
  if(!drag||drag.id!==e.pointerId)return
  if(drag.pin){drag.pin.move(p,e.shiftKey,e.altKey);return}
  if(drag.boundary){
    if(drag.boundary.move(p,gridTarget(raw,e)||raw))return
    drag.boundary=null
  }
  const dx=p[0]-drag.last[0],dy=p[1]-drag.last[1]
  if(drag.lasso){
    if(Math.hypot(dx,dy)<4)return
    s.blockPick?.brushMove(q)
  }else if(drag.handle){
    if(ground!=null){moveHandle(s.buffer,drag.handle,q);drag.handle.p=q}
  }else if(drag.draw){
    if(ground==null||Math.hypot(dx,dy)<3||s.ink.length>=3000)return
    s.ink.push(q)
  }else if(camera.active()&&(drag.pan||s.tool==='pan'||s.buffer)){
    if(drag.pan)s.projection.orbit(dx,dy)
    else s.projection.pan(dx,dy)
  }else if(drag.pan||s.tool==='pan'||s.buffer){
    map.pan(dx,dy)
  }
  drag.last=p
  if(drag.lasso)map.redrawDraft()
  else map.redraw()
}
canvas.onpointercancel=()=>{
  drag?.pin?.end(true)
  drag?.boundary?.end(true)
  if(drag?.draw)s.ink=[]
  if(drag?.lasso)s.blockPick?.brushCancel()
  drag=null;map.redraw()
}
canvas.onpointerup=e=>{
  if(!drag||drag.id!==e.pointerId)return
  const d=drag;drag=null;remember()
  if(d.pin){d.pin.end();return}
  if(d.boundary?.end())return
  const p=pos(e),raw=map.world(p),q=gridTarget(raw,e)||raw
  if(d.lasso){s.blockPick?.brushEnd(q);return}
  if(d.draw){if(s.ink.length>1)finish();else s.ink=[];return}
  if(s.buffer||s.vertical||d.pan||Math.hypot(p[0]-d.start[0],p[1]-d.start[1])>5)return
  if(s.tool==='pan'){
    if(s.blockPick){s.blockPick.pick(q,e.ctrlKey||e.metaKey,e.shiftKey,camera.active()?s.projection.pick(p):null);return}
    if(s.railPick){
      const to=map.hitRail(p)
      if(!to)return toast('Click a visible saved railway segment.')
      if(!s.base){s.base=to;refresh();return}
      if(s.base===to)return toast('Choose another segment to finish the trace.')
      s.trace=traceRail(s.city,{snapshot:s.city.id,fromId:s.base.id,toId:to.id})
      s.railPick=false
      if(s.trace.connected)map.fit(s.trace.bounds,1.45,true)
      refresh();return
    }
    const hit=map.hit(p)
    if(hit.feature?.assetRef&&innerWidth<721)document.body.classList.add('fold')
    choose(hit.feature?.id)
    if(hit.route||hit.group||hit.place&&!hit.place.feature){
      s.route=hit.route;s.group=hit.group;s.place=hit.place;refresh()
    }
    if(hit.zone)toast((hit.zone.prefab||hit.zone.kind)+' · saved zone')
    if(hit.base){s.base=hit.base;refresh()}
    return
  }
  if(s.alignment){
    const {next,error}=routeStep(p,q,e)
    if(error)return toast(error)
    return setAlignment(next)
  }
  if(!inside(s.city,q))return toast('Stay within the city boundary.')
  if(s.tool==='area'&&s.ink.length>=3){
    const [x,y]=s.ink[0],[u,v]=map.screen(s.ink[0])
    const distance=Math.hypot(q[0]-x,q[1]-y)
    if(distance<.05||distance<4&&Math.hypot(p[0]-u,p[1]-v)<10)return finish()
  }
  const prev=s.ink.at(-1)
  if(prev&&Math.hypot(prev[0]-q[0],prev[1]-q[1])<.05)return
  s.ink.push(q);toolbar(s);map.redraw()
  if(s.tool==='pin')finish()
}
canvas.ondblclick=()=>{if(s.blockPick)return s.blockPick.finish();if(s.ink.length>1)finish()}
document.addEventListener('keydown',e=>{
  if($('#handoff').open||$('#updates').open)return
  if(drag?.boundary&&e.key==='Escape'){drag.boundary.end(true);drag=null;return}
  if(drag?.pin&&e.key==='Escape'){drag.pin.end(true);drag=null;return}
  if(s.blockPick?.facing&&e.key==='Escape'){s.blockPick.faceStreet(false);return}
  if(s.blockPick&&e.key==='Escape'){drag=null;s.blockPick.pause();return}
  if(camera.active()&&e.key==='Escape'&&s.tool==='pan'&&!s.buffer&&!s.vertical&&!s.selection){camera.close();return}
  if(camera.active()&&e.key.startsWith('Arrow')&&e.target===canvas){
    e.preventDefault()
    s.projection.orbit(e.key==='ArrowLeft'?-25:e.key==='ArrowRight'?25:0,e.key==='ArrowUp'?-18:e.key==='ArrowDown'?18:0)
    return
  }
  if((s.blockPick||s.tool==='area'&&!s.buffer)&&(e.ctrlKey||e.metaKey)&&!e.altKey&&!e.isComposing&&!e.target.isContentEditable&&
     !e.target.matches('input,textarea,select')&&['y','z'].includes(e.key.toLowerCase())){
    e.preventDefault()
    const redo=e.shiftKey||e.key.toLowerCase()==='y'
    if(!drag&&s.blockPick)s.blockPick.history(redo)
    else if(!drag&&!redo)run(handle('back'))
    return
  }
  if(s.blockPick&&!e.target.matches('input,textarea,select,button,summary')){
    if(e.key==='Enter'){e.preventDefault();s.blockPick.finish()}
    if(e.key==='Backspace'){e.preventDefault();s.blockPick.undo()}
    return
  }
  if(e.key==='Escape'){drag=null;run(handle('cancel'));return}
  if(e.target.matches('input,textarea,select'))return
  if(s.alignment&&!e.isComposing&&!e.target.isContentEditable){
    const key=e.key.toLowerCase()
    if((e.ctrlKey||e.metaKey)&&!e.altKey&&(key==='z'||key==='y')){
      e.preventDefault()
      return run(handle(key==='y'||e.shiftKey?'redo':'back'))
    }
    if(!drag&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&/^[1-4]$/.test(key)){
      e.preventDefault()
      return run(handle('curve-'+Object.keys(routeModes)[Number(key)-1]))
    }
  }
  if(e.key==='Enter'&&s.ink.length&&!s.buffer)finish()
  if(e.key==='Backspace'&&s.ink.length&&!s.buffer)run(handle('back'))
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z'){
    e.preventDefault()
    const op=e.shiftKey?'redo':'undo'
    if(s.plan?.[op])run(handle(op))
  }
})
if(innerWidth<721)document.body.classList.add('fold')
window.addEventListener('pagehide',remember)
poll();setInterval(poll,2400)
