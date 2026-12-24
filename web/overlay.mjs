import {colors as ink,projectToImage} from '/scene.mjs'
import {areaAnchor,drawPath} from './canvas.mjs'
import {saveFile} from './host.mjs'
// Manual, full-extent reference image. No access to game files or map UI state.
const size = 4096
const paper = '#fffef5'
const clamp = (value,low,high) => Math.min(high,Math.max(low,value))

function drawFeature(ctx, f, pixel) {
  const path=drawPath(f,pixel,8), color=f.transport?.color??ink[f.kind]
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

function labels(ctx, features, pixel, width, height) {
  const occupied=[]
  ctx.font='600 18px "Segoe UI", sans-serif'
  ctx.textAlign='center'
  ctx.textBaseline='middle'
  ctx.lineWidth=4
  ctx.strokeStyle=paper
  ctx.setLineDash([])
  for (const f of features) {
    if (!f.name || f.kind!=='pin' && f.kind!=='area') continue
    const chars=Array.from(f.name.replace(/\s+/g,' ').trim())
    const name=chars.length>32 ? chars.slice(0,31).join('')+'…' : chars.join('')
    const w=ctx.measureText(name).width/2+5
    const [x,y]=f.kind==='pin' ? pixel(f.points[0]) : areaAnchor(f.points.map(pixel))
    if(x<0||x>width||y<0||y>height)continue
    const offsets=f.kind==='pin' ? [[0,-24],[0,24],[w+12,0],[-w-12,0]] : [[0,0],[0,-26],[0,26]]
    for (const [dx,dy] of offsets) {
      const u=clamp(x+dx,w,width-w), v=clamp(y+dy,14,height-14)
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

export function paintGuide(ctx,features,pixel,width,height){
  ctx.save()
  ctx.lineCap=ctx.lineJoin='round'
  for(const f of features)drawFeature(ctx,f,pixel)
  labels(ctx,features.slice().reverse(),pixel,width,height)
  ctx.restore()
}

export async function exportOverlay(scene) {
  if(!scene.features.length)throw Error('No accepted drawings to export.')
  const pixel=projectToImage(scene.bounds,size)
  const canvas=document.createElement('canvas')
  canvas.width=canvas.height=size
  try {
    const ctx=canvas.getContext('2d',{alpha:true})
    if (!ctx) throw Error('Browser cannot create the overlay canvas.')
    paintGuide(ctx,scene.features,pixel,size,size)
    const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'))
    if (!blob) throw Error('Browser could not encode the overlay. Retry with more memory available.')
    saveFile('city-plan-overlay.png',blob)
  } finally {
    canvas.width=canvas.height=0
  }
}
