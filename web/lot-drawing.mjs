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

// Match the simple perimeter accepted by the site's region query. A point
// along an edge is fine, but reversing along that edge creates an overlap.
const eps=1e-7
const cross=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0])
const areaM2=points=>Math.abs(points.reduce((sum,p,i)=>sum+cross(points[0],p,points[(i+1)%points.length]),0))/2
function doublesBack(a,b,c){
  return Math.abs(cross(a,b,c))<eps&&(a[0]-b[0])*(c[0]-b[0])+(a[1]-b[1])*(c[1]-b[1])>0
}
function sideProblem(points,i){
  const n=points.length,prev=(i+n-1)%n,next=(i+1)%n
  const a=points[i],b=points[next]
  if(dist(a,b)<=eps)return 'Keep corners apart.'
  if(doublesBack(points[prev],a,b)||doublesBack(a,b,points[(next+1)%n]))return 'Avoid doubling back over an edge.'
  const left=Math.min(a[0],b[0]),right=Math.max(a[0],b[0]),top=Math.min(a[1],b[1]),bottom=Math.max(a[1],b[1])
  for(let j=0;j<n;j++){
    if(j===prev||j===i||j===next)continue
    const c=points[j],d=points[(j+1)%n]
    if(Math.max(c[0],d[0])<left||Math.min(c[0],d[0])>right||
       Math.max(c[1],d[1])<top||Math.min(c[1],d[1])>bottom)continue
    if(cross(a,b,c)*cross(a,b,d)<=0&&cross(c,d,a)*cross(c,d,b)<=0)return 'Edges cross or touch. Move a corner.'
  }
  return null
}
const smallArea='Enclose at least 1 m².'
export function boundaryProblem(points){
  if(points.length<3)return 'Add at least three corners to enclose a site.'
  if(points.some(p=>!Number.isFinite(p?.[0])||!Number.isFinite(p?.[1])))return 'Keep the site inside the map.'
  for(let i=0;i<points.length;i++){
    const error=sideProblem(points,i)
    if(error)return error
  }
  return areaM2(points)<1?smallArea:null
}

// While dragging only the two incident edges change. Check these in linear
// time and validate the whole perimeter once on release. When drawing, the
// closing side is tentative, so its warning must never block another click.
const metres=n=>Number(n.toFixed(1))+' m'
const areaFormat=new Intl.NumberFormat('en-US',{maximumFractionDigits:0})
export function boundaryReading(points,index){
  const n=points.length,i=index??n-1,point=points[i]
  if(n<2||!point)return null
  const prev=(i+n-1)%n,first=dist(points[prev],point)
  if(n===2)return {point,label:metres(first),invalid:first<=eps}
  const second=dist(point,points[(i+1)%n]),area=areaM2(points)
  const incoming=sideProblem(points,prev),outgoing=sideProblem(points,i)
  const error=incoming||(outgoing&&index==null?'Closing edge conflicts. Keep drawing.':outgoing)||(area<1?smallArea:null)
  const lengths=metres(first)+' · '+(index==null?'Close ':'')+metres(second)
  const label=error||lengths+' · '+areaFormat.format(area)+' m² · '+(area/4046.8564224).toFixed(area<40?3:2)+' ac'
  return {point,label,invalid:!!error}
}

// Only the outline changes during a pointer gesture. Keep the camera, map
// and snap index intact until a real scene redraw, including when panning.
export function draftSurface(canvas,active,paint,redraw){
  let layer,frame
  function draw(){
    frame=undefined
    if(!active()){
      layer?.remove()
      layer=null
      return
    }
    if(!layer){
      layer=canvas.ownerDocument.createElement('canvas')
      layer.className='lot-ink'
      layer.setAttribute('aria-hidden','true')
      canvas.after(layer)
    }
    if(layer.width!==canvas.width)layer.width=canvas.width
    if(layer.height!==canvas.height)layer.height=canvas.height
    const ctx=layer.getContext('2d')
    ctx.resetTransform()
    ctx.clearRect(0,0,layer.width,layer.height)
    paint(ctx)
  }
  return {
    sync(){
      if(frame!==undefined)cancelAnimationFrame(frame)
      draw()
    },
    redrawDraft(){
      if(!active()||!layer)return redraw()
      if(frame===undefined)frame=requestAnimationFrame(draw)
    },
    captureDraft(ctx){
      if(layer&&active())ctx.drawImage(layer,0,0,ctx.canvas.width,ctx.canvas.height)
    }
  }
}

export function draftHandlers(model,map,{finish,notify,ready,inside}){
  const draft=()=>model.draft
  const repaint=map.redrawDraft??map.redraw
  // Even a foreshortened 8 m grid square must remain drawable.
  const near=(p,q)=>dist(p,q)<4&&dist(map.screen(p),map.screen(q))<10
  function done(){
    if(!model.drawing)return
    const pts=draft().slice()
    if(pts.length>3&&near(pts[0],pts.at(-1)))pts.pop()
    if(pts.length>512)return notify('Trace a simpler outline, or zoom in and work on one block.')
    const error=boundaryProblem(pts)
    if(error)return notify(error)
    model.cursor=null
    finish(pts)
  }
  function update(){
    ready(draft().length)
    repaint()
  }
  return {
    finish:done,
    boundaryChanged:update,
    move(q){
      if(!model.drawing||model.drawing!=='polygon')return
      if(model.cursor===q)return
      model.cursor=q;repaint()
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
  let active=false,held=false,outside=false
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
    s.boundaryFeedback=boundaryReading(points,index)
    changed()
  },320)
  return {
    move(pixel,q){
      if(!current()){clearTimeout(timer);s.boundaryFeedback=null;return true}
      if(!active&&dist(pixel,p)<4)return true
      clearTimeout(timer)
      if(button===2||!vertex&&!active)return false
      active=true
      outside=!inside(q)
      if(!outside)points[index]=q
      s.boundaryFeedback=outside?{point:points[index],label:'Stay inside the map.',invalid:true}:boundaryReading(points,index)
      changed()
      return true
    },
    end(cancel=false){
      clearTimeout(timer)
      s.boundaryFeedback=null
      if(!current())return true
      if(cancel){
        if(active){points.splice(0,points.length,...original);changed()}
        return true
      }
      if(button===2){
        const next=points.slice()
        next.splice(index,1)
        const error=next.length>=3?boundaryProblem(next):s.buffer?'An area needs at least three corners.':null
        if(error)notify(error)
        else{points.splice(index,1);changed()}
        return true
      }
      if(active){
        const error=outside?'Stay inside the map.':points.length>=3?boundaryProblem(points):
          points.length===2&&dist(...points)<=eps?'Keep corners apart.':null
        if(error){
          points.splice(0,points.length,...original)
          notify(error)
        }
        changed()
        return true
      }
      if(held)return true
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
    const close=!hit.index&&!s.buffer&&points.length>=3&&(s.blockPick?.drawing==='polygon'||s.tool==='area')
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
