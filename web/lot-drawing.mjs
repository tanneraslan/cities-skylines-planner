// Simplify in the active projection, returning the original map coordinates.
const dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1])
export function simplifyTrace(points,tolerance,project=p=>p){
  if(points.length<3)return points.slice()
  const pixels=points.map(p=>project(p))
  const keep=new Set([0,points.length-1]),stack=[[0,points.length-1]]
  while(stack.length){
    const [i,j]=stack.pop(),[x,y]=pixels[i],[u,v]=pixels[j]
    const dx=u-x,dy=v-y,n=dx*dx+dy*dy||1
    let best=tolerance,k=-1
    for(let a=i+1;a<j;a++){
      const [p,q]=pixels[a],t=Math.max(0,Math.min(1,((p-x)*dx+(q-y)*dy)/n))
      const d=Math.hypot(p-x-t*dx,q-y-t*dy)
      if(d>best){best=d;k=a}
    }
    if(k!==-1){keep.add(k);stack.push([i,k],[k,j])}
  }
  return points.filter((_,i)=>keep.has(i))
}

export function draftHandlers(model,map,{finish,notify,ready,inside}){
  const draft=()=>model.draft
  // Even a foreshortened 8 m grid square must remain drawable.
  const near=(p,q)=>dist(p,q)<4&&dist(map.screen(p),map.screen(q))<10
  function done(){
    if(!model.drawing)return
    const pts=draft().slice()
    if(pts.length>3&&near(pts[0],pts.at(-1)))pts.pop()
    if(pts.length<3)return notify('Add at least three corners to enclose a site.')
    if(pts.length>512)return notify('Trace a simpler outline, or zoom in and work on one block.')
    model.cursor=null
    finish(pts)
  }
  function update(){
    ready(draft().length)
    map.redraw()
  }
  return {
    finish:done,
    boundaryChanged:update,
    move(q){
      if(!model.drawing||model.drawing!=='polygon')return
      model.cursor=q;map.redraw()
    },
    undo(){if(model.drawing){draft().pop();update()}},
    addPoint(q){
      if(!inside(q))return notify('Keep the site inside the map.')
      const points=draft()
      if(points.length>=3&&near(points[0],q))return done()
      if(!points.length||!near(points.at(-1),q))points.push(q)
      update()
    },
    brushStart(q){
      if(model.drawing!=='lasso'||!inside(q))return false
      model.draft=[q];model.cursor=null;update();return true
    },
    brushMove(q){if(model.drawing==='lasso'&&inside(q)&&draft().length<3500)draft().push(q)},
    brushCancel(){if(model.drawing==='lasso'){model.draft=[];update()}},
    brushEnd(q){
      if(model.drawing!=='lasso')return
      if(inside(q))draft().push(q)
      model.draft=simplifyTrace(draft(),2,map.screen)
      update();done()
    }
  }
}

// Screen-space hit radii stay usable in every camera. Include the closing edge.
export function boundaryHit(points,p,project){
  const pixels=points.map(q=>project(q))
  let best=10,hit
  for(const [index,q] of pixels.entries()){
    const d=dist(q,p)
    if(d<best){hit={index,vertex:true};best=d}
  }
  if(hit||points.length<2)return hit
  best=6
  for(let i=0;i<pixels.length;i++){
    const j=(i+1)%pixels.length
    const [x,y]=pixels[i],dx=pixels[j][0]-x,dy=pixels[j][1]-y
    const t=((p[0]-x)*dx+(p[1]-y)*dy)/(dx*dx+dy*dy)
    if(!(t>0&&t<1))continue
    const d=dist(p,[x+t*dx,y+t*dy])
    if(d<best){hit={index:i+1,vertex:false};best=d}
  }
  return hit
}

export function boundaryTarget(s){
  if(s.buffer?.kind==='area')return s.buffer.points
  if(s.blockPick?.drawing==='polygon')return s.blockPick.draft
  if(s.tool==='area'&&!s.buffer)return s.ink
}

// A press starts as a candidate. Moving off an edge before the hold completes
// leaves ordinary panning intact. A short first-corner tap still closes a site.
export function boundaryGesture(s,map,p,button,{inside,notify,update}){
  const points=boundaryTarget(s)
  if(!points?.length||![0,2].includes(button))return
  const hit=boundaryHit(points,p,map.screen)
  if(!hit||button===2&&!hit.vertex)return
  const {index,vertex}=hit,original=points.slice()
  const current=()=>boundaryTarget(s)===points
  let active=false,held=false
  const changed=()=>{
    if(s.blockPick?.drawing==='polygon')s.blockPick.cursor=null
    update()
  }
  const timer=vertex?null:setTimeout(()=>{
    if(!current())return
    held=true
    if(points.length>=512)return notify('This boundary already has 512 corners.')
    const q=map.world(p)
    if(!inside(q))return
    const a=points[index-1],b=points[index%points.length]
    const dx=b[0]-a[0],dy=b[1]-a[1]
    const t=((q[0]-a[0])*dx+(q[1]-a[1])*dy)/(dx*dx+dy*dy)
    if(!(t>0&&t<1))return
    points.splice(index,0,[a[0]+dx*t,a[1]+dy*t])
    active=true
    changed()
  },320)
  return {
    move(pixel,q){
      if(!current()){clearTimeout(timer);return true}
      if(!active&&dist(pixel,p)<4)return true
      clearTimeout(timer)
      if(button===2||!vertex&&!active)return false
      active=true
      if(inside(q)){points[index]=q;changed()}
      return true
    },
    end(cancel=false){
      clearTimeout(timer)
      if(!current())return true
      if(cancel){
        if(active){points.splice(0,points.length,...original);changed()}
        return true
      }
      if(button===2){
        if(s.buffer&&points.length<=3)notify('An area needs at least three corners.')
        else{points.splice(index,1);changed()}
        return true
      }
      if(active||held)return true
      // Short taps still go to the sketch tool. It checks world distance as
      // well as pixels so adjacent grid corners survive foreshortening.
      return !!s.buffer&&vertex
    }
  }
}

export function mapHint(s,map,p,world,inRing){
  const points=boundaryTarget(s)
  if(points){
    const hit=boundaryHit(points,p,map.screen)
    if(!hit)return
    if(!hit.vertex)return 'Hold to insert a corner'
    const close=!hit.index&&s.blockPick?.drawing==='polygon'&&points.length>=3
    return (close?'Click to finish · ':'')+'Drag to move · Right-click to remove'
  }
  const b=s.blockPick
  if(b){
    if(b.drawing)return
    const picked=s.orbiting?s.projection.pick(p):null
    const rows=b.zones.length?b.zones:[{row:b.report}]
    for(const [zi,z] of rows.entries()){
      if(picked&&picked.zi!==zi)continue
      const row=z.row
      if(!row)continue
      const fit=row===b.report?b.fit:row.fit
      const index=picked?.i??row.lots.findIndex((l,i)=>inRing(fit?.lots[i]?.outline??l.outline,world))
      const lot=row.lots[index]
      if(!lot)continue
      return [lot.displayName||lot.name,lot.packageName,lot.spanM+' × '+lot.depthM+' m',
        lot.pinned?'Pinned':lot.lockedFields?.length?'Keeping '+lot.lockedFields.join(', '):'Ctrl-click to pin',
        z.dirty?'Previous preview':''].filter(Boolean).join(' · ')
    }
    const edge=b.zones.find(z=>inRing(z.polygon,world))
    if(edge)return edge.name+' · '+Math.round(edge.lengthM)+' m frontage'
    return
  }
  if(s.tool!=='pan'||s.buffer||s.railPick||s.vertical)return
  const hit=map.hit(p)
  if(hit.feature?.assetRef)return // Saved building pins already have a rich card.
  const f=hit.feature??hit.base??hit.route??hit.place??hit.zone
  if(f)return [f.name||f.prefab,f.kind,f.status].filter(Boolean).join(' · ')
}
