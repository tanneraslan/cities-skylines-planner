// Markers are a screen overlay. Away from a visible marker, resolve the
// actual projected volume or the drawn plan-view parcel.
function inside(poly,[x,y]){
  let sign=0
  for(let i=0;i<poly.length;i++){
    const [a,b]=poly[i],[u,v]=poly[(i+1)%poly.length]
    const side=(u-a)*(y-b)-(v-b)*(x-a)
    if(Math.abs(side)<1e-6)continue
    if(sign&&sign!==Math.sign(side))return false
    sign=Math.sign(side)
  }
  return !!sign
}
export function pickPin(items,[x,y],view){
  let best,nearest=Infinity
  for(const item of items){
    if(!item.r)continue
    const d=Math.hypot(x-item.x,Math.min(Math.abs(y-item.y),Math.abs(y-item.markerY)))
    if(d<=item.r+3&&d<=nearest){nearest=d;best=item}
  }
  if(best)return best
  if(view)return view.pick([x,y],items)
  for(let i=items.length-1;i>=0;i--){
    const item=items[i]
    if(item.corners&&inside(item.corners,[x,y]))return item
  }
}

// Always draw and pick the same handle, even with camera yaw or foreshortening.
export function rotationGrip({corners,x,y,markerY,outline,top},view){
  if(!corners)return
  const [[ax,ay],[bx,by]]=corners
  // Perspective projection does not preserve the midpoint of an edge.
  const [u,v]=view?view.screen(outline[0].map((a,k)=>(a+outline[1][k])/2),top):[(ax+bx)/2,(ay+by)/2]
  const dx=u-x,dy=v-y,d=Math.hypot(dx,dy)
  if(d<.01)return
  const reach=Math.max(d+23,38)
  let center=[x+dx*reach/d,y+dy*reach/d]
  if(Math.hypot(center[0]-x,center[1]-markerY)<27)
    center=[center[0]+28*dx/d,center[1]+28*dy/d]
  return {from:[u,v],center}
}

export function editablePin(state,pin){
  return pin.assetRef?.lotCells&&!state.blockPick&&!state.atlas&&!state.railPick&&
    !state.naming&&!state.pickBreak&&!state.vertical&&
    (state.buffer?state.buffer===pin:state.tool==='pan'&&!state.ink.length&&pin.id===state.selection)
}

export function pinControl(state,items,p){
  if(state.layers.buildings===false||!state.opacity||state.orbiting&&!state.projection.showInk)return
  const item=items.find(i=>editablePin(state,i.pin))
  if(!item)return
  const view=state.orbiting?state.projection.view():null
  const grip=rotationGrip(item,view)
  const rotate=grip&&Math.hypot(p[0]-grip.center[0],p[1]-grip.center[1])<=13
  if(rotate||pickPin(items,p,view)===item)return {item,rotate:!!rotate,view}
}

const rad=Math.PI/180
export function pinBearing(ref){
  if(!ref.frontageOffsetM)return 0
  const [[x,y],[u,v]]=ref.frontageOffsetM
  return (Math.atan2(x+u,-y-v)/rad+360)%360
}

// Use a fixed roof plane, not the ground under the pointer. Keep an off-center
// grab anchored and always derive the next pose from the original dimensions.
export function pinDrag({item,rotate,view},pixel,world){
  const {pin,top}=item,origin=pin.points[0],ref=pin.assetRef,angle=pinBearing(ref)
  const at=view?p=>view.at(p,top):world
  const start=at(pixel)
  const heading=([x,y])=>Math.atan2(x-origin[0],origin[1]-y)/rad
  return (p,shift=false)=>{
    const end=at(p)
    if(rotate){
      if(Math.hypot(p[0]-item.x,p[1]-item.y)<6)return
      const raw=angle+heading(end)-heading(start)
      const degrees=((shift?Math.round(raw/15)*15:raw)%360+360)%360
      const c=Math.cos(degrees*rad),s=Math.sin(degrees*rad)
      const {width,depth}=ref.lotCells
      const frontageOffsetM=[-4*width,4*width].map(x=>[x*c+4*depth*s,x*s-4*depth*c])
      return {points:[origin],assetRef:{...ref,frontageOffsetM},label:(Math.round(degrees*10)/10%360)+'°'}
    }
    let dx=end[0]-start[0],dy=end[1]-start[1]
    if(shift){
      const c=Math.cos(angle*rad),s=Math.sin(angle*rad),along=dx*c+dy*s
      dx=c*along;dy=s*along
    }
    return {points:[[origin[0]+dx,origin[1]+dy]],assetRef:ref,label:Math.hypot(dx,dy).toFixed(1)+' m'}
  }
}
