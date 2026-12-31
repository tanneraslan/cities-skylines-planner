import {projection,groundBounds} from './projection.mjs'
import {sample} from '/spatial.mjs'
import {pinEnvelope,footprint,namedFloors} from '/asset-pin.mjs'
import {terrainMesh,baseMesh,planMesh,massMesh,visiblePlans} from './city-mesh.mjs'
import {api} from './host.mjs'
import {unpackModel,roofMask,modelKey} from '/building-model.mjs'
import {composeRow} from '/composition.mjs'
import {renderer} from './renderer.mjs'
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v))
const rad=Math.PI/180

async function loadModel(ref,detail='area'){
  const q=new URLSearchParams({detail,id:ref.packageId,version:ref.version,assetId:ref.assetId})
  const model=unpackModel(await api('building-model?'+q),ref)
  if(model)model.mask=roofMask(model)
  return model
}

// Keep at most two reads running even if the whole block changes in flight.
// Replace the waiting list on each edit so obsolete choices don't hold up a shuffle.
export function modelQueue(redraw,load=loadModel){
  const models=new Map(),running=new Set(),previous=new Map()
  const retries=new Map()
  function cancelRetry(key){
    const timer=retries.get(key)
    if(timer!=null)clearTimeout(timer)
    retries.delete(key)
  }
  // Only the 3D draw pass can see a pending replacement. Measurements,
  // lot checks and detail upgrades must wait for fresh evidence.
  const display={get:key=>models.has(key)?models.get(key):previous.get(key)}
  let wanted=new Map(),waiting=[],generation=0
  async function read(key,ref,token){
    running.add(key)
    let model=null
    try{model=await load(ref,key.startsWith('full:')?'full':'area')}catch{
      // A failed refresh request is different from a verified missing mesh.
      // Let other lots load while the last visible model waits for one retry.
      if(token===generation&&wanted.has(key)&&previous.has(key)&&!retries.has(key)){
        running.delete(key)
        retries.set(key,setTimeout(()=>{
          retries.set(key,null) // Ready to load, with no more retries this generation.
          waiting.unshift(key)
          pump()
        },350))
        pump()
        return
      }
    }
    running.delete(key)
    if(token===generation&&wanted.has(key)){
      cancelRetry(key)
      previous.delete(key)
      if(!model)previous.delete('full:'+key)
      models.set(key,model??null)
      redraw()
    }else if(wanted.has(key)){
      // The view reopened before an old request settled.
      waiting.unshift(key)
    }
    pump()
  }
  function pump(){
    while(running.size<2&&waiting.length){
      const key=waiting.shift()
      if(!running.has(key)&&!models.has(key))read(key,wanted.get(key),generation)
    }
  }
  function sync(refs,detail){
    wanted=new Map(refs.map(ref=>[modelKey(ref),ref]))
    // A single inspected model may upgrade after its first preview. Both
    // reads share the same concurrency cap and playset invalidation rules.
    const selected=detail&&modelKey(detail)
    const full=selected&&wanted.has(selected)?'full:'+selected:null
    if(full&&models.has(selected))wanted=new Map([[full,detail],...wanted])
    for(const key of previous.keys())if(!wanted.has(key)&&key!==full)previous.delete(key)
    for(const key of retries.keys())if(!wanted.has(key))cancelRetry(key)
    waiting=[...wanted.keys()].filter(key=>!models.has(key)&&!running.has(key)&&retries.get(key)==null)
    for(const key of models.keys())if(!wanted.has(key)&&(!wanted.size||key.startsWith('full:')||models.size>wanted.size+16))models.delete(key)
    pump()
  }
  function clear(){
    generation++
    for(const key of retries.keys())cancelRetry(key)
    wanted.clear();waiting=[];models.clear();previous.clear()
  }
  function refresh(){
    generation++
    for(const key of retries.keys())cancelRetry(key)
    for(const [key,model] of models)if(model&&wanted.has(key))previous.set(key,model)
    wanted.clear();waiting=[];models.clear()
  }
  return {sync,clear,refresh,models,display}
}

const keyOf=lot=>modelKey(lot.item.assetRef)
// The flat plan uses the same area previews as 3D. Keep the small silhouettes
// when panning, but only request a bounded set of distinct visible models.
export function flatModels(block,models,screen,width,height,limit=32){
  if(!block||block.drawing)return []
  const roofs=new Map(),visible=new Map()
  const zones=block.zones?.length?block.zones:[{row:block.report}]
  for(const {row} of zones)for(const lot of row?.lots??[]){
    const key=keyOf(lot),cached=models.has(key)
    // Remember unavailable geometry too. A large street should not cycle
    // through failed requests as full model buffers leave the working set.
    const shape=cached?models.get(key)?.mask??null:block.roofs?.get(key)
    if(shape!==undefined){
      roofs.set(key,shape)
      if(!cached)continue
    }
    const corners=lot.outline.map(p=>screen(p))
    const xs=corners.map(p=>p[0]),ys=corners.map(p=>p[1])
    const l=Math.min(...xs),r=Math.max(...xs),t=Math.min(...ys),b=Math.max(...ys)
    if(r<0||b<0||l>width||t>height||Math.max(r-l,b-t)<6)continue
    const priority=(cached?3:0)+(lot.selected?0:row===block.report?1:2)
    const distance=Math.hypot(l+r-width,t+b-height)
    const old=visible.get(key)
    if(!old||priority<old.priority||priority===old.priority&&distance<old.distance)
      visible.set(key,{ref:lot.item.assetRef,priority,distance})
  }
  block.roofs=roofs
  return [...visible.values()].sort((a,b)=>a.priority-b.priority||a.distance-b.distance)
    .slice(0,limit).map(v=>v.ref)
}

function inspected(models,key){
  const area=models.get(key),full=models.get('full:'+key)
  if(!full||area?.parts.some(p=>p.tile)&&!full.parts.some(p=>p.tile))return area
  return full
}

// Resolve only visible building pins with known lots. Keep a small working
// set in dense districts and prioritize the pin being moved or inspected.
export function pinScene(s,v,models,ground,options={},limit=32){
  if(!s.city.buildingModels||!s.opacity||s.atlas||s.layers.buildings===false||options.showInk===false)return []
  const editing=s.buffer?.assetRef?s.buffer:null
  const plans=visiblePlans(s,options)
  if(editing&&!editing.id)plans.push(editing)
  const pins=[]
  for(const original of plans){
    const pin=editing?.id&&original.id===editing.id?editing:original
    const a=pin.assetRef
    if(!a?.lotCells||!a.assetId||!a.version)continue
    const center=pin.points[0],spanM=a.lotCells.width*8,depthM=a.lotCells.depth*8
    const selected=pin===editing||pin.id===s.selection
    if(!selected&&v.z*Math.max(spanM,depthM)<6)continue
    const base=ground(center),outline=footprint(pin)
    const key=modelKey(a),preview=models.get(key),model=selected?inspected(models,key):preview
    // Keep the same conservative extent across the area-to-detail transition.
    // Otherwise a shorter detail model could evict itself on every other draw.
    const height=Math.max(preview?.info.heightM??0,model?.info.heightM??0,2+3.5*(namedFloors(a.assetName)??2))
    const extra=Math.max(preview?.info.overhangM??0,model?.info.overhangM??0)
    const scale=1+2*extra/Math.min(spanM,depthM)
    const bounds=extra?outline.map(p=>p.map((u,i)=>center[i]+(u-center[i])*scale)):outline
    if(!v.intersectsVolume(bounds,base,base+height+.07,16))continue
    const [x,y]=v.screen(center,base+height/2)
    const lot={item:pin,assetId:a.assetId,center,outline,spanM,depthM,selected,showFront:!!a.frontageOffsetM}
    pins.push({lot,outline,model,base,top:base+(model?.info.heightM??0)+.07,
      distance:selected?-1:Math.hypot(x-v.width/2,y-v.height/2)})
  }
  // Sort back into stable plan order so panning doesn't reshuffle GPU batches.
  const near=new Set(pins.slice().sort((a,b)=>a.distance-b.distance).slice(0,limit))
  return pins.filter(e=>near.has(e)).map((e,i)=>({...e,zi:0,i}))
}

export function setupCamera(s,map,{remember,toast}){
  const canvas=document.querySelector('#model'),bar=document.querySelector('#modelTools')
  const pitch=bar.querySelector('input'),compass=bar.querySelector('[data-orbit=north]')
  const isolate=bar.querySelector('[data-orbit=isolate]'),focus=document.querySelector('#modelFocus')
  const trigger=document.querySelector('#view3d'),cam=map.cam
  let engine,baseKey,planKey,pinKey,editKey,tile,groundTile,frame,modelNet
  let decks
  let yaw=0,tilt=49,perspective=true,showInk=true,solo=false
  const active=()=>!canvas.hidden
  let update,entries=[],cache,scoreKey
  const pinVolumes=new Map()
  const queue=modelQueue(()=>{
    if((active()||s.blockPick)&&!update)update=setTimeout(()=>{update=null;map.redraw()},150)
  },(ref,detail)=>s.city?.buildingModels?loadModel(ref,detail):null)
  const {models,display}=queue
  // The same package version can gain or lose a dependency when changing
  // playsets. Drop both successful and failed reads without touching pins.
  s.resetModels=()=>{
    if(active())queue.refresh()
    else queue.clear()
    scoreKey=null
    const block=s.blockPick??s.parkedLots
    if(!block){if(active())map.redraw();return}
    block.roofs=null
    block.spacingStudy=null
    document.querySelector('.frontage [data-composition]')?.replaceChildren()
    for(const el of document.querySelectorAll('.frontage [data-model],.frontage [data-height]'))
      el.textContent='Model unverified'
    map.redraw()
  }
  const ground=([x,y])=>(sample(s.city,'terrain',x,y)??s.city.seaLevel)+(s.layers.water&&sample(s.city,'water',x,y)||0)
  function view(){
    const {x,y,z}=cam,width=canvas.clientWidth,height=canvas.clientHeight
    if(cache&&cache.x===x&&cache.y===y&&cache.z===z&&cache.width===width&&cache.height===height&&
        cache.yaw===yaw&&cache.tilt===tilt&&cache.perspective===perspective&&cache.city===s.city&&cache.water===s.layers.water)return cache
    cache={x,y,z,width,height,yaw,tilt,perspective,city:s.city,water:s.layers.water,h:ground([x,y])}
    Object.assign(cache,projection(cache,ground))
    return cache
  }
  let flatPreview=false
  function redraw(){
    if(!frame&&(active()||flatPreview||s.blockPick&&s.city?.buildingModels))
      frame=requestAnimationFrame(draw)
  }
  function deckPath(edge){
    const lines=decks?.get(edge)
    if(!lines)return null
    const path=new Path2D(),v=view()
    for(const points of lines){
      for(const [i,p] of points.entries())path[i?'lineTo':'moveTo'](...v.screen(p,p[2]))
    }
    return path
  }
  function bounds(){
    const v=view()
    return v.bounds??=groundBounds(v,s.city.bounds)
  }
  // Only capture the two map surfaces. WebGL can discard its drawing buffer
  // after presentation, so repaint and copy in the same animation frame.
  function capture(ctx){
    if(!active()||!engine||!canvas.width)throw Error('Wait for 3D to load and try again.')
    const v=view()
    engine.draw({...v,opacity:s.opacity,layers:s.layers})
    ctx.drawImage(canvas,0,0,ctx.canvas.width,ctx.canvas.height)
    return {kind:perspective?'perspective':'orthographic',yawDegrees:((yaw%360)+360)%360,
      tiltDegrees:tilt,target:[v.x,v.y,v.h],plansVisible:showInk,isolated:solo}
  }
  function scene(block){
    const zones=block?.zones?.length?block.zones:[{row:block?.report}]
    const entries=[]
    for(const [zi,z] of zones.entries()){
      const current=z.row===block?.report
      for(const [i,lot] of (z.row?.lots??[]).entries()){
        const fit=(current?block.fit:z.row.fit)?.lots[i]
        const base=ground(lot.center)
        const model=lot.selected?inspected(display,keyOf(lot)):display.get(keyOf(lot))
        const height=model?.info.heightM??(lot.namedFloors??2)*3.5
        entries.push({zi,i,lot,fit,current,model,base,top:base+height,outline:fit?.outline??lot.outline})
      }
    }
    return entries
  }
  function studyStreet(block){
    const row=block?.report,lots=row?.lots
    if(!lots?.length||block.dragHint)return
    const card=document.querySelector('.frontage [data-composition]')
    if(!card||scoreKey===row&&card.firstChild)return
    if(!lots.every(lot=>models.has(keyOf(lot))))return
    scoreKey=row
    const score=composeRow(lots,lots.map(lot=>models.get(keyOf(lot))),row)
    const summary=document.createElement('summary'),detail=document.createElement('details')
    detail.append(summary)
    block.spacingStudy=null
    if(score.spacing){
      const range=values=>{
        const lo=Math.min(...values),hi=Math.max(...values)
        return (lo===hi?lo:lo+'–'+hi)+' m'
      }
      const fronts=score.spacing.fronts.filter(Boolean),gaps=score.spacing.betweenM.filter(Number.isFinite)
      summary.textContent='Building spacing'+(gaps.length?' · '+range(gaps):'')
      if(fronts.length){
        detail.append('Facade setbacks · '+range(fronts.map(f=>f.setbackM)))
        block.spacingStudy={row,detail,spacing:score.spacing}
        detail.ontoggle=()=>{
          if(detail.open)detail.scrollIntoView({block:'nearest'})
          map.redraw()
        }
      }
    }else{
      summary.textContent='Street continuity'+(score.score==null?'':' · '+score.score+'/100')
      if(score.wallPercent!=null)detail.append(score.wallPercent+'% street wall · '+score.largestGapM+' m longest gap')
    }
    for(const reason of [...score.reasons,'Selected frontage only. Original models before adjustments.']){
      const line=document.createElement('small');line.textContent=reason;detail.append(line)
    }
    card.replaceChildren(detail)
  }
  function syncBuildingMesh(block,pins){
    entries=scene(block)
    // Load the selected building first, then its street, then the other rows.
    const refs=[[],[],[]]
    for(const entry of entries){
      const rank=entry.lot.selected?0:entry.current?1:2
      refs[rank].push(entry.lot.item.assetRef)
    }
    for(const entry of pins)refs[entry.lot.selected?0:2].push(entry.lot.item.assetRef)
    queue.sync(refs.flat(),refs[0].length===1?refs[0][0]:null)
    const ready=pins.filter(e=>e.model)
    engine.pins.sync(ready,massMesh)
    pinVolumes.clear()
    for(const entry of ready)pinVolumes.set(entry.lot.item.id,entry)
    const {textured,rebuilt}=engine.buildings.sync(entries,massMesh)
    const loading=entries.some(e=>!models.has(keyOf(e.lot)))
    if(!block)return
    if(rebuilt||!block.roofs)block.roofs=new Map(entries.map(e=>{
      const key=keyOf(e.lot)
      return [key,e.model===undefined?block.roofs?.get(key):e.model?.mask??null]
    }))
    const lots=block.report?.lots??[]
    const heightEl=document.querySelector('.selection-info [data-height]')
    if(heightEl){
      const m=inspected(models,heightEl.dataset.height)
      heightEl.textContent=m?m.info.heightM+' m tall · '+m.info.widthM+' × '+m.info.depthM+' m footprint span':m===undefined?'Reading height…':'Estimated volume · exact height unavailable'
    }
    studyStreet(block)
    for(const [i,lot] of lots.entries()){
      const model=lot.selected?inspected(models,keyOf(lot)):models.get(keyOf(lot)),info=model?.info
      const el=document.querySelector('.frontage [data-lot="'+i+'"] [data-model]')
      if(!el)continue
      const label=info?'Mesh · '+info.heightM+' m high · '+info.widthM+' × '+info.depthM+' m span'+
        (model.mask?' · '+model.mask.percent+'% projected cover':'')+
        (info.frontGapM>0?' · '+info.frontGapM+' m from front':'')+(info.overhangM?' · Projects '+info.overhangM+' m beyond lot':''):
        !models.has(keyOf(lot))?'Reading model…':'Lot box · '+(lot.namedFloors||2)+' floors estimated'
      if(el.textContent!==label)el.textContent=label
    }
    if(entries.length){
      const total=entries.filter(e=>e.model).length
      const settled=entries.filter(e=>models.has(keyOf(e.lot))).length
      focus.textContent=loading?'Reading shapes · '+settled+' of '+entries.length:total+' of '+entries.length+' models · '+(textured?textured+' textured':'Study colors')+
        (entries.some(e=>e.fit?.adjusted)?' · Fit preview':'')+(total<entries.length?' · '+(entries.length-total)+' estimated boxes':'')
      const stale=block.zones?.filter(z=>z.dirty&&z.row).length
      if(stale)focus.textContent+=' · '+stale+' pending '+(stale===1?'street':'streets')
      focus.hidden=false
    }
  }
  function draw(){
    frame=null
    if(!active()){
      const flat=document.querySelector('#map')
      const refs=s.city?.buildingModels&&s.blockPick?
        flatModels(s.blockPick,models,map.screen,flat.clientWidth,flat.clientHeight):[]
      if(refs.length)queue.sync(refs)
      else if(flatPreview)queue.clear()
      if(refs.length)studyStreet(s.blockPick)
      flatPreview=!!refs.length
      return
    }
    flatPreview=false
    if(!canvas.clientWidth||!s.city)return
    try{
      engine??=renderer(canvas)
      const {x,y,z}=cam,{city,layers:l}=s
      const b=city.bounds,w=canvas.clientWidth,h=canvas.clientHeight
      const extent=Math.max(w,h)/z
      // Retain sub-metre geometry near the target without rebuilding a huge
      // city-wide mesh when the player pans, rotates or switches projection.
      const spacing=clamp(.4*2**Math.floor(Math.log2(extent/128)),.4,96)
      if(!groundTile||spacing!==groundTile.spacing||groundTile.city!==city||
         Math.hypot(groundTile.x-x,groundTile.y-y)>spacing*48){
        engine.ground(terrainMesh(b,x,y,spacing),city)
        groundTile={spacing,x,y,city}
      }
      const step=clamp(2**Math.ceil(Math.log2(extent/145)),4,96)
      const radius=step*158
      const key=[city.id,step,l.water,l.roads,l.rails,l.lots].join()
      const visible=bounds()
      if(baseKey!==key||!tile||Math.hypot(tile.x-x,tile.y-y)>radius*.32||modelNet!==map.network||
        visible.some((v,i)=>i<2?v<tile.rect[i]:v>tile.rect[i])){
        const focus=[x-radius,y-radius,x+radius,y+radius]
        const rect=focus.map((v,i)=>i<2?Math.min(v,visible[i]-radius*.5):Math.max(v,visible[i]+radius*.5))
        const base=baseMesh(s,map.network,rect,step,focus)
        decks=base.decks
        engine.upload(1,base.surfaces)
        tile={x,y,rect};baseKey=key;modelNet=map.network
        planKey=null
      }
      const block=s.blockPick??s.parkedLots
      const selected=s.plan.features.find(f=>f.id===s.selection)
      isolate.hidden=!selected
      if(!selected&&solo){solo=false;controls()}
      bar.querySelector('[data-orbit=street]').hidden=!s.blockPick?.report?.lots.length
      const editing=s.buffer?.assetRef?s.buffer:null
      const pins=pinScene(s,view(),display,ground,{solo,showInk})
      const modeled=new Set(pins.filter(e=>e.model).map(e=>e.lot.item.id))
      const next=[s.plan.revision,s.selection,editing?.id,s.projectId,s.tab,s.studioPage,s.studioBreak,s.studioCompare?.id,z,l.review,l.draft,l.accepted,l.buildings,l.legacy,l.former,showInk,solo,l.pipe,l.power,l.facilities,
        ...Object.keys(l).filter(k=>k.startsWith('svc_')&&l[k]===false)].join()
      if(next!==planKey){
        engine.upload(3,planMesh(s,z,{solo,showInk,buildingPass:false}))
        planKey=next
        pinKey=null
      }
      const keys=JSON.stringify([...modeled])
      if(pinKey!==keys){
        engine.upload(4,planMesh(s,z,{solo,showInk,buildingPass:true,modeled}))
        pinKey=keys
        editKey=null
      }
      // Updating a building shouldn't rebuild every planned road and utility.
      const pose=editing?[editing.points[0],editing.assetRef.frontageOffsetM,editing.assetRef.assetId].join():''
      if(pose!==editKey){
        engine.upload(2,editing?planMesh(s,z,{solo,showInk,editOnly:true,modeled}):new Float32Array())
        editKey=pose
      }
      focus.textContent=[showInk&&selected?.name,showInk&&selected?.mode==='bridge'&&'Dashed bridge plan · deck unverified',
        l.pipe&&'Pipes in blue',l.power&&'Power in magenta'].filter(Boolean).join(' · ')
      focus.hidden=!focus.textContent
      syncBuildingMesh(block,pins)
      if(pins.length){
        const pending=pins.filter(e=>e.model===undefined).length
        const estimates=pins.length-modeled.size
        const readout=pending?'Reading planned buildings…':[
          modeled.size&&modeled.size+' planned model'+(modeled.size===1?'':'s'),
          estimates&&estimates+' estimate'+(estimates===1?'':'s')
        ].filter(Boolean).join(' · ')
        focus.textContent=[focus.textContent,readout].filter(Boolean).join(' · ')
        focus.hidden=false
      }
      engine.draw({...view(),opacity:s.opacity,layers:s.layers})
      compass.querySelector('img').style.transform='rotate('+(-yaw)+'deg)'
      pitch.value=tilt
      bar.querySelector('output').textContent=Math.round(tilt)+'°'
    }catch(e){close();toast(e.message,8500)}
  }
  function close(){
    s.clearHover?.()
    s.orbiting=false
    flatPreview=!!(s.blockPick&&s.city?.buildingModels)
    if(!flatPreview)queue.clear()
    entries=[]
    engine?.buildings.clear()
    engine?.pins.clear()
    pinVolumes.clear()
    clearTimeout(update);update=null
    canvas.hidden=bar.hidden=true;trigger.hidden=false
    document.querySelector('#map').removeAttribute('aria-describedby')
    document.body.classList.remove('orbiting')
    map.redraw();remember()
  }
  function open(){
    if(!s.city)return
    s.clearHover?.()
    s.orbiting=true
    canvas.hidden=bar.hidden=false;trigger.hidden=true
    document.body.classList.add('orbiting')
    controls();map.redraw()
    const surface=document.querySelector('#map')
    surface.setAttribute('aria-describedby','orbitHelp')
    surface.focus({preventScroll:true})
  }
  function controls(){
    for(const el of bar.querySelectorAll('[aria-pressed]')){
      const k=el.dataset.orbit
      el.setAttribute('aria-pressed',String(k==='ink'?showInk:k==='isolate'?solo:k==='perspective'?perspective:!perspective))
    }
  }
  trigger.onclick=open
  bar.onclick=e=>{
    s.clearHover?.()
    const op=e.target.closest('button')?.dataset.orbit
    if(op==='flat')return close()
    if(op==='roof'){perspective=false;tilt=0}
    if(op==='street'&&s.blockPick?.report){
      const r=s.blockPick.report
      perspective=false;tilt=73;yaw=180+r.bearing
      const corners=r.lots.flatMap(l=>l.outline)
      const middle=k=>(Math.min(...corners.map(v=>v[k]))+Math.max(...corners.map(v=>v[k])))/2
      cam.x=middle(0);cam.y=middle(1)
      const height=Math.max(...r.lots.map(v=>models.get(keyOf(v))?.info.heightM??(v.namedFloors??2)*3.5))
      const offset=canvas.clientWidth>650?354:0
      cam.z=clamp(Math.min((canvas.clientWidth-offset-40)/(r.lengthM+10),canvas.clientHeight/(height+40))*.82,.02,12)
      pan(-offset/2,0)
    }
    if(op==='north')yaw=0
    if(op==='ortho'||op==='perspective')perspective=op==='perspective'
    if(op==='ink'){showInk=!showInk;if(!showInk)solo=false}
    if(op==='isolate'){solo=!solo;showInk=true}
    controls();map.redraw()
  }
  pitch.oninput=()=>{s.clearHover?.();tilt=Number(pitch.value);map.redraw()}
  function pan(dx,dy){
    const a=yaw*rad,v=dy/Math.max(.18,Math.cos(tilt*rad)),b=s.city.bounds
    cam.x=clamp(cam.x-(Math.cos(a)*dx-Math.sin(a)*v)/cam.z,b.minX,b.maxX)
    cam.y=clamp(cam.y-(Math.sin(a)*dx+Math.cos(a)*v)/cam.z,-b.maxZ,-b.minZ)
  }
  function orbit(dx,dy){
    s.clearHover?.()
    yaw-=dx*.36;tilt=clamp(tilt+dy*.28,0,73);map.redraw()
  }
  let flatUnavailable=false
  // Reuse one context and texture pair across flat and tilted views.
  // The 2D overlay copies the result before the drawing buffer expires.
  s.flatTerrain=(w,h)=>{
    if(active()||flatUnavailable)return
    try{
      engine??=renderer(canvas)
      return engine.flat(s.city,cam,s.layers,w,h)
    }catch{
      flatUnavailable=true
    }
  }
  canvas.addEventListener('webglcontextlost',e=>{
    e.preventDefault();engine=null;flatUnavailable=true;baseKey=groundTile=null
    if(active()){close();toast('Graphics paused. Reopen 3D to try again.')}
    else map.relief()
  })
  canvas.addEventListener('webglcontextrestored',()=>{flatUnavailable=false;map.relief()})
  new ResizeObserver(()=>map.redraw()).observe(canvas)
  new ResizeObserver(()=>{
    if(active())bar.parentElement.style.setProperty('--camera-height',bar.offsetHeight+'px')
  }).observe(bar)
  s.drawModel=redraw
  // A ground rectangle can fit while a tower roof is above the viewport.
  // Keep the chosen projection and pitch, backing out only as far as needed.
  function framePins(pins){
    const volumes=pins.map(pin=>pinVolumes.get(pin.id)??pinEnvelope(s.city,pin,cam.z))
    for(let pass=0;pass<24&&cam.z>.018;pass++){
      const v=view(),margin=Math.min(95,v.height*.15,v.width*.15)
      const outside=({outline,top,base})=>outline.some(p=>[base,top].some(alt=>{
        const [x,y]=v.screen(p,alt)
        return !v.inFront(p,alt)||x<margin||y<margin||x>v.width-margin||y>v.height-margin
      }))
      if(!volumes.some(outside))break
      cam.z=Math.max(.018,cam.z*.78)
    }
    map.redraw()
  }
  s.projection={view,pan,orbit,bounds,capture,deckPath,framePins,plans:()=>visiblePlans(s,{solo,showInk}),
    pinVolume(pin){
      const entry=pinVolumes.get(pin.id)
      if(entry?.lot.item===pin)return {outline:entry.outline,base:entry.base,top:entry.top,surface:entry.surface}
    },
    revealPlans(){showInk=true;solo=false;controls()},
    entry:lot=>entries.find(e=>e.lot===lot),
    pick:p=>view().pick(p,entries),get showInk(){return showInk},get solo(){return solo}}
  return {active,close,open}
}
