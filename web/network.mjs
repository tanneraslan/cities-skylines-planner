import {dist,limit,styles,inkWidth} from '../src/network-joins.mjs'
export {prepareNetwork,roadStyle,styles,inkWidth} from '../src/network-joins.mjs'

function bezier(c,screen){
  const path=new Path2D()
  path.moveTo(...screen(c[0]))
  path.bezierCurveTo(...screen(c[1]),...screen(c[2]),...screen(c[3]))
  return path
}
function paint(ctx,list,z,raised=false){
  // Stroke casings before fills so connected arms keep a single outer border.
  const buckets=new Map()
  for(const part of list){
    const {type,width}=part.style,key=type+width
    if(!buckets.has(key))buckets.set(key,{type,path:new Path2D(),width:inkWidth(part.style,z)})
    buckets.get(key).path.addPath(part.path)
  }
  const rows=[...buckets.values()].sort((a,b)=>a.width-b.width)
  const roads=rows.filter(r=>r.type!=='rail')
  const rim=limit(.72+1.4*z,.8,2.4)
  function ink(row,color,width){
    ctx.lineWidth=width
    ctx.strokeStyle=color
    ctx.stroke(row.path)
  }
  if(raised)for(const row of rows)ink(row,'#31292940',row.width+rim+limit(z*3,2,5))
  for(const row of roads)ink(row,raised?'#714938':styles[row.type].edge,row.width+rim)
  for(const row of roads)ink(row,styles[row.type].fill,row.width)
  for(const row of rows)if(row.type==='rail'){
    ink(row,styles.rail.edge,row.width)
    if(z>.19){
      ink(row,styles.rail.fill,row.width*.52)
      ctx.lineCap='butt'
      ctx.setLineDash([limit(z*.9,1,2),Math.max(4,z*6)])
      ink(row,styles.rail.edge,row.width+1.2)
      ctx.setLineDash([])
      ctx.lineCap='round'
    }
  }
}

export function paintNetwork(ctx,net,layers,visible,screen,z,box){
  const inView=p=>p.bounds[0]<=box[2]&&p.bounds[2]>=box[0]&&p.bounds[1]<=box[3]&&p.bounds[3]>=box[1]
  const active=new Set(),extra=[]
  for(const p of net.parts)if(layers[p.edge.kind]&&inView(p)){
    p.path=p.edge.path
    p.edge.drawWidth=inkWidth(p.style,z)
    active.add(p)
  }
  for(const p of net.joins)if(layers[p.edge.kind]&&inView(p)){
    p.path=bezier(p.c,screen)
    active.add(p);extra.push(p)
  }
  ctx.save()
  ctx.setLineDash([])
  paint(ctx,active,z)
  const decks=[]
  if(z>.085)for(const {p,top,bottom,sin} of net.crossings){
    if(!active.has(top)||!active.has(bottom))continue
    const [x,y]=screen(p)
    const radius=limit((inkWidth(bottom.style,z)+inkWidth(top.style,z)*.65+5)/Math.max(.36,sin)*.72,6,130)
    if(x < -radius||y < -radius||x>ctx.canvas.clientWidth+radius||y>ctx.canvas.clientHeight+radius)continue
    const parts=[top]
    for(const sibling of top.siblings||[]){
      if(active.has(sibling)&&[0,3].some(i=>dist(sibling.c[i],p)*z<radius+3&&Math.abs(sibling.c[i][2]-p[2])<8))
        parts.push(sibling)
    }
    ctx.save()
    ctx.beginPath();ctx.arc(x,y,radius,0,Math.PI*2);ctx.clip()
    paint(ctx,parts,z,true)
    ctx.restore()
    decks.push({x,y,radius,parts})
  }
  if(layers.centerlines){
    // Inspect raw save evidence without drawing the cartographic links.
    const curves=new Path2D()
    for(const p of active)if(!p.join)curves.addPath(p.path)
    ctx.setLineDash([])
    ctx.lineWidth=3
    ctx.strokeStyle='#ffffffcb'
    ctx.stroke(curves)
    ctx.lineWidth=1.5
    ctx.strokeStyle='#105da0'
    ctx.stroke(curves)
  }
  ctx.restore()
  // Add only to paths used for picking. IDs, saved cubics and the snap index
  // remain the original ones. A join can extend beyond its owner's raw bounds.
  const shown=new Set(visible)
  for(const p of extra){
    if(!shown.has(p.edge)){
      p.edge.path=new Path2D()
      p.edge.drawWidth=inkWidth(p.style,z)
      visible.push(p.edge);shown.add(p.edge)
    }
    p.edge.path.addPath(p.path)
  }
  return decks
}
export function hitDeck(ctx,decks,p,z){
  for(let i=decks.length-1;i>=0;i--){
    const d=decks[i]
    if(Math.hypot(p[0]-d.x,p[1]-d.y)>d.radius)continue
    for(const part of d.parts){
      ctx.lineWidth=Math.max(3,inkWidth(part.style,z))
      if(ctx.isPointInStroke(part.path,...p))return part.edge
    }
  }
}
