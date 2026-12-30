import {projection,groundBounds} from './projection.mjs'
import {sample} from '/spatial.mjs'
import {pinEnvelope} from '/asset-pin.mjs'
import {terrainMesh,baseMesh,planMesh,massMesh,visiblePlans} from './city-mesh.mjs'
import {api} from './host.mjs'
import {unpackModel,roofMask,modelKey} from '/building-model.mjs'
import {composeRow} from '/composition.mjs'
import {renderer} from './renderer.mjs'
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v))
const rad=Math.PI/180

async function loadModel(ref){
  const q=new URLSearchParams({detail:'area',id:ref.packageId,version:ref.version,assetId:ref.assetId})
  const model=unpackModel(await api('building-model?'+q),ref)
  if(model)model.mask=roofMask(model)
  return model
}

// Keep at most two reads running even if the whole block changes in flight.
// Replace the waiting list on each edit so obsolete choices don't hold up a shuffle.
export function modelQueue(redraw,load=loadModel){
  const models=new Map(),running=new Set()
  let wanted=new Map(),waiting=[],generation=0
  async function read(key,ref,token){
    running.add(key)
    let model=null
    try{model=await load(ref)}catch{/* An unavailable model keeps its selectable envelope. */}
    running.delete(key)
    if(token===generation&&wanted.has(key)){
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
  function sync(refs){
    wanted=new Map(refs.map(ref=>[modelKey(ref),ref]))
    waiting=[...wanted.keys()].filter(key=>!models.has(key)&&!running.has(key))
    for(const key of models.keys())if(!wanted.has(key)&&(!wanted.size||models.size>wanted.size+16))models.delete(key)
    pump()
  }
  function clear(){
    generation++
    wanted.clear();waiting=[];models.clear()
  }
  return {sync,clear,models}
}

const keyOf=lot=>modelKey(lot.item.assetRef)

export function setupCamera(s,map,{remember,toast}){
  const canvas=document.querySelector('#model'),bar=document.querySelector('#modelTools')
  const pitch=bar.querySelector('input'),compass=bar.querySelector('[data-orbit=north]')
  const isolate=bar.querySelector('[data-orbit=isolate]'),focus=document.querySelector('#modelFocus')
  const trigger=document.querySelector('#view3d'),cam=map.cam
  let engine,baseKey,planKey,editKey,tile,groundTile,frame,modelNet
  let decks
  let yaw=0,tilt=49,perspective=true,showInk=true,solo=false
  const active=()=>!canvas.hidden
  let update,entries=[],cache,scoreKey
  const queue=modelQueue(()=>{
    if(active()&&!update)update=setTimeout(()=>{update=null;map.redraw()},150)
  },ref=>s.city?.buildingModels?loadModel(ref):null)
  const {models}=queue
  // The same package version can gain or lose a dependency when changing
  // playsets. Drop both successful and failed reads without touching pins.
  s.resetModels=()=>{
    queue.clear();entries=[];scoreKey=null
    engine?.buildings.clear()
    const block=s.blockPick??s.parkedLots
    if(!block)return
    block.roofs=null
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
  function redraw(){if(active()&&!frame)frame=requestAnimationFrame(draw)}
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
        const model=models.get(keyOf(lot))
        const height=model?.info.heightM??(lot.namedFloors??2)*3.5
        entries.push({zi,i,lot,fit,current,model,base,top:base+height,outline:fit?.outline??lot.outline})
      }
    }
    return entries
  }
  function syncBuildingMesh(block){
    entries=scene(block)
    // Load the selected building first, then its street, then the other rows.
    const refs=[[],[],[]]
    for(const entry of entries){
      const rank=entry.lot.selected?0:entry.current?1:2
      refs[rank].push(entry.lot.item.assetRef)
    }
    queue.sync(refs.flat())
    const {textured,rebuilt}=engine.buildings.sync(entries,massMesh)
    const loading=entries.some(e=>e.model===undefined)
    if(!block)return
    if(rebuilt||!block.roofs)block.roofs=new Map(entries.map(e=>[keyOf(e.lot),e.model?.mask]))
    const lots=block.report?.lots??[]
    const heightEl=document.querySelector('.selection-info [data-height]')
    if(heightEl){
      const m=models.get(heightEl.dataset.height)
      heightEl.textContent=m?m.info.heightM+' m tall · '+m.info.widthM+' × '+m.info.depthM+' m footprint span':m===undefined?'Reading height…':'Estimated volume · exact height unavailable'
    }
    const card=document.querySelector('.frontage [data-composition]')
    const rowReady=lots.every(lot=>models.has(keyOf(lot)))
    if(!rowReady&&card&&card.firstChild){card.replaceChildren();scoreKey=null}
    if(lots.length&&card&&rowReady&&(scoreKey!==block.report||!card.firstChild)){
      scoreKey=block.report
      const score=composeRow(lots,lots.map(lot=>models.get(keyOf(lot))))
      const summary=document.createElement('summary'),detail=document.createElement('details')
      summary.textContent='Street continuity'+(score.score==null?'':' · '+score.score+'/100')
      detail.append(summary)
      if(score.wallPercent!=null)detail.append(score.wallPercent+'% street wall · '+score.largestGapM+' m longest gap')
      for(const reason of [...score.reasons,'Selected frontage only. Original models before adjustments.']){
        const line=document.createElement('small');line.textContent=reason;detail.append(line)
      }
      card.replaceChildren(detail)
    }
    for(const [i,lot] of lots.entries()){
      const model=models.get(keyOf(lot)),info=model?.info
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
      const settled=entries.filter(e=>e.model!==undefined).length
      focus.textContent=loading?'Reading shapes · '+settled+' of '+entries.length:total+' of '+entries.length+' models · '+(textured?textured+' textured':'Study colors')+
        (entries.some(e=>e.fit?.adjusted)?' · Fit preview':'')+(total<entries.length?' · '+(entries.length-total)+' estimated boxes':'')
      const stale=block.zones?.filter(z=>z.dirty&&z.row).length
      if(stale)focus.textContent+=' · '+stale+' pending '+(stale===1?'street':'streets')
      focus.hidden=false
    }
  }
  function draw(){
    frame=null
    if(!active()||!canvas.clientWidth||!s.city)return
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
      const next=[s.plan.revision,s.selection,editing?.id,s.projectId,s.tab,s.studioPage,s.studioBreak,s.studioCompare?.id,z,l.review,l.draft,l.accepted,l.buildings,l.legacy,l.former,showInk,solo,l.pipe,l.power,l.facilities,
        ...Object.keys(l).filter(k=>k.startsWith('svc_')&&l[k]===false)].join()
      if(next!==planKey){
        engine.upload(3,planMesh(s,z,{solo,showInk}))
        planKey=next
        editKey=null
      }
      // Updating a building shouldn't rebuild every planned road and utility.
      const pose=editing?[editing.points[0],editing.assetRef.frontageOffsetM,editing.assetRef.assetId].join():''
      if(pose!==editKey){
        engine.upload(2,editing?planMesh(s,z,{solo,showInk,editOnly:true}):new Float32Array())
        editKey=pose
      }
      focus.textContent=[showInk&&selected?.name,showInk&&selected?.mode==='bridge'&&'Dashed bridge plan · deck unverified',
        l.pipe&&'Pipes in blue',l.power&&'Power in magenta'].filter(Boolean).join(' · ')
      focus.hidden=!focus.textContent
      syncBuildingMesh(block)
      engine.draw({...view(),opacity:s.opacity,layers:s.layers})
      compass.querySelector('img').style.transform='rotate('+(-yaw)+'deg)'
      pitch.value=tilt
      bar.querySelector('output').textContent=Math.round(tilt)+'°'
    }catch(e){close();toast(e.message,8500)}
  }
  function close(){
    s.clearHover?.()
    s.orbiting=false
    queue.clear();entries=[];scoreKey=null
    engine?.buildings.clear()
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
    const volumes=pins.map(pin=>pinEnvelope(s.city,pin,cam.z))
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
    revealPlans(){showInk=true;solo=false;controls()},
    entry:lot=>entries.find(e=>e.lot===lot),
    pick:p=>view().pick(p,entries),get showInk(){return showInk},get solo(){return solo}}
  return {active,close,open}
}
