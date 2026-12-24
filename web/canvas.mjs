export function drawPath(f, pixel, radius=6) {
  const path = new Path2D()
  if (f.curves?.length) {
    for(const [start,a,b,end] of f.curves){
      path.moveTo(...pixel(start))
      path.bezierCurveTo(...pixel(a),...pixel(b),...pixel(end))
    }
  } else if (f.cubics?.length) {
    path.moveTo(...pixel(f.cubics[0][0]))
    for (const [,a,b,end] of f.cubics) path.bezierCurveTo(...pixel(a), ...pixel(b), ...pixel(end))
  } else if (f.kind==='pin') {
    path.arc(...pixel(f.points[0]),radius,0,2*Math.PI)
  } else {
    path.moveTo(...pixel(f.points[0]))
    for (const p of f.points.slice(1)) path.lineTo(...pixel(p))
    if (f.kind==='area') path.closePath()
  }
  return path
}

// Use an interior horizontal span even for concave polygons. A bounding box
// midpoint alone can put a label in a river or outside a U-shaped region.
export function areaAnchor(points) {
  const ys=points.map(p=>p[1]), low=Math.min(...ys), high=Math.max(...ys)
  let best=points[0], longest=0
  for (const fraction of [.5,.35,.65,.2,.8]) {
    const y=low+(high-low)*fraction, xs=[]
    let [x0,y0]=points.at(-1)
    for (const [x1,y1] of points) {
      if ((y0>y)!==(y1>y)) xs.push(x0+(x1-x0)*(y-y0)/(y1-y0))
      x0=x1
      y0=y1
    }
    xs.sort((a,b)=>a-b)
    for (let i=1;i<xs.length;i+=2) {
      const length=(xs[i]-xs[i-1])*(1-Math.abs(fraction-.5))
      if (length>longest) {
        longest=length
        best=[(xs[i]+xs[i-1])/2,y]
      }
    }
  }
  return best
}

export function pointer(canvas,event){
  const r=canvas.getBoundingClientRect()
  return [event.clientX-r.left,event.clientY-r.top]
}
export function wheelZoom(canvas,map,changed=()=>{}){
  canvas.onwheel=event=>{
    event.preventDefault()
    const amount=Math.max(-500,Math.min(500,event.deltaY))
    map.zoom(Math.exp(-amount*.0016),pointer(canvas,event))
    changed()
  }
}
