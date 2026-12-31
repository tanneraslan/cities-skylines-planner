import {copyText} from './host.mjs'
// Explicit map-only snapshot. The planner has no access to other windows.
export async function openHandoff(s,map,canvas,api){
  const dialog=document.querySelector('#handoff')
  if(dialog.open)return
  const get=id=>dialog.querySelector('#'+id)
  const preview=get('viewPreview')
  const send=get('shareView'),clear=get('clearView'),copy=get('copyView')
  const status=get('viewStatus'),message=get('viewQuestion')
  const {city,plan,selection}=s
  const f=plan.features.find(v=>v.id===selection)
  const trace=s.trace
  const focus=trace?{kind:'railTrace',fromId:trace.fromId,toId:trace.toId}:s.route?{kind:'transit',id:s.route.id}:s.base?{kind:'segment',id:s.base.id}:s.place?.id?{kind:'place',id:s.place.id}:undefined
  const request={focus,snapshot:city.id,revision:plan.revision,selection:f?.id??null,
    layers:Object.keys(s.layers).filter(k=>s.layers[k]),
    comparison:!!s.comparison,importedRoutes:city.transit!==city.observedTransit}
  await new Promise(resolve=>requestAnimationFrame(resolve))
  if(city!==s.city||plan!==s.plan||selection!==s.selection||trace!==s.trace)throw Error('Map changed. Reopen Agent view.')
  request.bbox=map.viewBounds()
  const [left,top,right,bottom]=request.bbox
  if(right<=left||bottom<=top)throw Error('Move the view over the city before sharing.')
  const k=Math.min(1,1280/Math.max(canvas.width,canvas.height))
  preview.width=request.width=Math.max(1,Math.round(canvas.width*k))
  preview.height=request.height=Math.max(1,Math.round(canvas.height*k))
  const ctx=preview.getContext('2d')
  if(s.orbiting)request.camera=s.projection.capture(ctx)
  else{
    // The flat canvas is transparent beyond the save boundary.
    ctx.fillStyle=getComputedStyle(canvas.parentElement).backgroundColor
    ctx.fillRect(0,0,preview.width,preview.height)
  }
  ctx.drawImage(canvas,0,0,preview.width,preview.height)
  map.captureDraft(ctx)
  const extent=request.camera?request.camera.kind+' · '+request.camera.tiltDegrees.toFixed(0)+'° tilt':Math.round(right-left)+' m across'
  get('viewSubject').textContent=(trace?'Saved rail trace':f?.name||s.route?.name||s.base?.prefab||s.place?.name||city.cityName)+' · '+extent
  message.value=''
  send.disabled=clear.disabled=true
  get('viewReady').hidden=true
  status.textContent='Checking for a shared view…'
  dialog.showModal()
  const session=dialog.session=Symbol()
  let current
  function show(shared){
    current=shared
    clear.disabled=!current
    send.disabled=false
    send.textContent=current?'Replace shared view':'Share with MCP'
    status.textContent=shared?'Shared '+new Date(shared.created).toLocaleTimeString()+
      (shared.stale?' · Earlier map or plan':'')+(shared.selectionName?' · '+shared.selectionName:''):'No map preview shared.'
  }
  async function update(body){
    send.disabled=clear.disabled=true
    try{
      const {shared}=await api('agent-view',body)
      if(session!==dialog.session)return
      show(shared)
      get('viewReady').hidden=!body?.rgba
      if(body?.rgba){
        get('viewPrompt').value='Use the city_planner MCP. Read get_map_view, then check planner_context and the current geometry before making recommendations. '+(trace?'Use trace_rail with the shared snapshot, fromId and toId. If the save changed, locate the current segments first. ':'')+(body.question||'Review this area and suggest improvements. Leave changes for my approval.')
        if(body.camera)get('viewPrompt').value+=' This is a 3D '+body.camera.kind+' view. Use geometry for positions because the view bounds are approximate.'
        copy.textContent='Copy prompt'
      }
    }catch(e){if(session===dialog.session){status.textContent=e.message;send.disabled=false;clear.disabled=!current}}
  }
  send.onclick=()=>{
    const pixels=ctx.getImageData(0,0,preview.width,preview.height).data
    const blocks=[]
    for(let i=0;i<pixels.length;i+=24576)blocks.push(btoa(String.fromCharCode(...pixels.subarray(i,i+24576))))
    return update({...request,question:message.value,rgba:blocks.join('')})
  }
  clear.onclick=()=>current&&update({clear:true,id:current.id})
  copy.onclick=async()=>{
    const box=get('viewPrompt')
    try{await copyText(box.value);copy.textContent='Copied'}
    catch{box.focus();box.select();copy.textContent='Press Ctrl+C'}
  }
  dialog.onclose=()=>{dialog.session=null;preview.width=1;message.value='';get('viewPrompt').value=''}
  await update()
}
