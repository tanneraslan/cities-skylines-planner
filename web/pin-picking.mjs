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
