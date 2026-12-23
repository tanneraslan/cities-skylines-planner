// Manual, full-extent reference image. No access to game files or map UI state.
const size = 4096
const ink = { road:'#205dc3', rail:'#9f331d', sketch:'#b73464', area:'#207958', pin:'#673eab' }
const paper = '#fffef5'
const clamp = (value,low,high) => Math.min(high,Math.max(low,value))

function drawPath(f, pixel) {
  const path = new Path2D()
  if (f.cubics?.length) {
    path.moveTo(...pixel(f.cubics[0][0]))
    for (const [,a,b,end] of f.cubics) path.bezierCurveTo(...pixel(a), ...pixel(b), ...pixel(end))
  } else if (f.kind==='pin') {
    path.arc(...pixel(f.points[0]),8,0,2*Math.PI)
  } else {
    path.moveTo(...pixel(f.points[0]))
    for (const p of f.points.slice(1)) path.lineTo(...pixel(p))
    if (f.kind==='area') path.closePath()
  }
  return path
}

function drawFeature(ctx, f, pixel) {
  const path=drawPath(f,pixel), color=f.transport?.color??ink[f.kind]
  function stroke(style,width,dash=[]) {
    ctx.lineWidth=width
    ctx.strokeStyle=style
    ctx.setLineDash(dash)
    ctx.stroke(path)
  }
  if (f.kind==='area' || f.kind==='pin') {
    ctx.fillStyle=f.kind==='area' ? color+'35' : color
    ctx.fill(path,'evenodd')
    stroke(paper,f.kind==='area'?5:4)
    if (f.kind==='area') stroke(color,2.5)
    return
  }
  const dash=f.mode==='tunnel' ? [14,14] : f.kind==='sketch' ? [3,8] : []
  if (f.mode==='bridge') stroke('#14213d',11)
  stroke(paper,f.mode==='bridge'?8:7,dash)
  stroke(color,f.kind==='sketch'?2:4,dash)
  if(f.transport)for(const st of f.transport.stops){
    const p=new Path2D()
    p.arc(...pixel(f.points[st.index]),5,0,Math.PI*2)
    ctx.fillStyle=paper;ctx.fill(p);ctx.strokeStyle=color;ctx.lineWidth=2;ctx.stroke(p)
  }
  if (f.kind==='rail') {
    // Keep the centre ticks in phase with tunnel dashes.
    ctx.lineCap='butt'
    stroke('#ffddad',1.8,f.mode==='tunnel' ? [7,21] : [7,6])
    ctx.lineCap='round'
  }
}

// Use an interior horizontal span even for concave polygons. A bounding box
// midpoint alone can put a label in a river or outside a U-shaped region.
function areaAnchor(points) {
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

function labels(ctx, features, pixel) {
  const occupied=[]
  ctx.font='600 18px "Segoe UI", sans-serif'
  ctx.textAlign='center'
  ctx.textBaseline='middle'
  ctx.lineWidth=4
  ctx.strokeStyle=paper
  ctx.setLineDash([])
  for (const f of features) {
    if (f.kind!=='pin' && f.kind!=='area') continue
    const chars=Array.from(f.name.replace(/\s+/g,' ').trim())
    const name=chars.length>32 ? chars.slice(0,31).join('')+'…' : chars.join('')
    const w=ctx.measureText(name).width/2+5
    const [x,y]=f.kind==='pin' ? pixel(f.points[0]) : areaAnchor(f.points.map(pixel))
    const offsets=f.kind==='pin' ? [[0,-24],[0,24],[w+12,0],[-w-12,0]] : [[0,0],[0,-26],[0,26]]
    for (const [dx,dy] of offsets) {
      const u=clamp(x+dx,w,size-w), v=clamp(y+dy,14,size-14)
      if (f.kind==='pin' && Math.abs(u-x)<w+10 && Math.abs(v-y)<22) continue
      if (occupied.some(([a,b,r])=>Math.abs(u-a)<w+r && Math.abs(v-b)<26)) continue
      occupied.push([u,v,w])
      ctx.fillStyle=ink[f.kind]
      ctx.strokeText(name,u,v)
      ctx.fillText(name,u,v)
      break
    }
  }
}

export async function exportOverlay(city,features) {
  const {minX,maxX,minZ,maxZ}=city.bounds
  if (![minX,maxX,minZ,maxZ].every(Number.isFinite) || maxX<=minX || maxZ<=minZ)
    throw Error('The map needs valid bounds for overlay export.')
  const accepted=features.filter(f=>f.status==='accepted')
  if (!accepted.length) throw Error('Accept a drawing before exporting an overlay.')
  const pixel=([east,south])=>[
    size*(east-minX)/(maxX-minX),
    size*(south+maxZ)/(maxZ-minZ)
  ]
  const layer=f=>f.kind==='area'?0:f.kind==='pin'?4:f.mode==='bridge'?3:f.mode==='tunnel'?1:2
  accepted.sort((a,b)=>layer(a)-layer(b))
  const canvas=document.createElement('canvas')
  canvas.width=canvas.height=size
  try {
    const ctx=canvas.getContext('2d',{alpha:true})
    if (!ctx) throw Error('Browser cannot create the overlay canvas.')
    ctx.lineCap=ctx.lineJoin='round'
    for (const f of accepted) drawFeature(ctx,f,pixel)
    labels(ctx,accepted.slice().reverse(),pixel)
    const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'))
    if (!blob) throw Error('Browser could not encode the overlay. Retry with more memory available.')
    const link=document.createElement('a')
    link.download='city-plan-overlay.png'
    link.href=URL.createObjectURL(blob)
    try {
      document.body.append(link)
      link.click()
    } finally {
      link.remove()
      setTimeout(()=>URL.revokeObjectURL(link.href),60000)
    }
  } finally {
    canvas.width=canvas.height=0
  }
}
