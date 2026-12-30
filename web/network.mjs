// Cartographic geometry only. Never extend a saved edge used for snapping,
// lane evidence, grade checks, or plan exports. Units are metres, east/south/up.
const dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1])
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]
const cross=(a,b)=>a[0]*b[1]-a[1]*b[0]
const sub=(a,b)=>[a[0]-b[0],a[1]-b[1]]
const limit=(x,a,b)=>Math.max(a,Math.min(x,b))
const mix=(a,b,t)=>a.map((x,k)=>x+(b[k]-x)*t)
const unit=(a,b)=>{const d=dist(a,b)||1;return sub(a,b).map(x=>x/d)}
const bounds=c=>c.reduce(([x,y,r,b],[a,d])=>[Math.min(x,a),Math.min(y,d),Math.max(r,a),Math.max(b,d)],[Infinity,Infinity,-Infinity,-Infinity])

// Schematic widths purposely leave space for the median between parallel roads.
export const styles={
  dirt:    {fill:'#e2d2b7',edge:'#9f907a',min:.82},
  street:  {fill:'#fffefa',edge:'#85877e',min:1.25},
  avenue:  {fill:'#ffdf91',edge:'#a37a35',min:2.25},
  ramp:    {fill:'#ffd5ad',edge:'#ab603f',min:1.45},
  freeway: {fill:'#f8a172',edge:'#9a5238',min:2.85},
  rail:    {fill:'#f9f2e7',edge:'#544e55',min:1.6}
}
export function roadStyle(edge){
  const name=edge.prefab||''
  const lanes=Number(/(\d+)\s*[- ]?lanes?\b/i.exec(name)?.[1]||0)
  if(edge.kind==='rails')return {type:'rail',width:/single/i.test(name)?3.6:5.4}
  if(/gravel|dirt/i.test(name))return {type:'dirt',width:5}
  if(/highway|freeway|motorway|\bramp\b/i.test(name)){
    const n=/asymmetric/i.test(name)&&name.includes('+')?5:lanes||(/ramp/i.test(name)?1:3)
    return {type:n===1?'ramp':'freeway',width:Math.min(22,3.4*n+2.3)}
  }
  if(/large|medium|bridge|boulevard|avenue/i.test(name)||lanes>=4)
    return {type:'avenue',width:/large/i.test(name)||lanes>=6?18:13}
  return {type:'street',width:/alley|pedestrian|narrow/i.test(name)||lanes===1?5:8}
}
export function inkWidth(style,z){
  const min=styles[style.type].min
  return Math.max(min,Math.min(style.width*z,min+13*Math.sqrt(z)))
}
function curvePoint(c,t){
  const u=1-t
  return c[0].map((x,i)=>x*u*u*u+3*c[1][i]*u*u*t+3*c[2][i]*u*t*t+c[3][i]*t*t*t)
}
function samples(c){
  const len=dist(c[0],c[1])+dist(c[1],c[2])+dist(c[2],c[3])
  const n=limit(Math.ceil(len/9),2,160)
  return Array.from({length:n+1},(_,i)=>curvePoint(c,i/n))
}
function arm(piece,end){
  const v=end?[...piece.c].reverse():piece.c
  const p=v[0],tangent=unit(p,v.find(q=>dist(q,p)>.01)||p)
  return {piece,p,tangent}
}
// Many highway tapers start *inside* the previous curve. Join to its nearest
// point rather than doubling back to the other endpoint and drawing a loop.
function toward(a,b){
  const p=a.p,line=b.piece.samples
  let q=b.p,d=dist(p,q)
  if(dot(sub(p,q),b.tangent)<0){
    for(let i=1;i<line.length;i++){
      const x=line[i-1],y=line[i],v=sub(y,x)
      const c=mix(x,y,limit(dot(v,sub(p,x))/(dot(v,v)||1),0,1))
      if(dist(c,p)<d){q=c;d=dist(c,p)}
    }
  }
  return {a,b,p,q,d}
}
function bend(p,q,tangent){
  const u=unit(q,p)
  const t=limit(dot(u,tangent),0,1)
  const delta=dist(p,q)*.34
  return mix(p,q,1/3).map((v,i)=>i<2?v+(tangent[i]-u[i])*t*delta:v)
}
function link(a,b,p,q){
  const c=[p,bend(p,q,a.tangent),q===b.p?bend(q,p,b.tangent):mix(q,p,1/3),q]
  const owner=a.piece.style.width<=b.piece.style.width?a.piece:b.piece
  return {c,bounds:bounds(c),style:owner.style,edge:owner.edge,join:true,samples:samples(c)}
}
// At a junction with a cross street, the two halves of a divided avenue
// can be set well back on both sides. Continue the through street first
// and let side streets terminate along it instead of zig-zagging via them.
function through(pair){
  const {a,b,p,q}=pair
  if(q!==b.p||a.piece.style.type!==b.piece.style.type||a.piece.style.type==='rail')return 0
  const u=unit(q,p)
  if(dot(u,a.tangent)<.90||dot(u,b.tangent)>-.90)return 0
  return Math.min(a.piece.style.width,b.piece.style.width)
}
function connectors(arms){
  if(arms.length<2||arms.length>32)return []
  const pairs=[]
  for(const [i,a] of arms.entries())for(const b of arms.slice(i+1)){
    if(a.piece===b.piece||dist(a.p,b.p)>160||Math.abs(a.p[2]-b.p[2])>6)continue
    const left=toward(a,b),right=toward(b,a)
    pairs.push(left.d<=right.d?left:right)
  }
  // Minimum spanning forest over *one* saved node. No proximity snapping
  // between unrelated endpoints, between transport modes, or across decks.
  const component=new Map(arms.map(a=>[a,a])),out=[]
  for(const pair of pairs)pair.priority=through(pair)
  let spine
  for(const pair of pairs.sort((a,b)=>b.priority-a.priority||a.d-b.d)){
    const {a,b,p,q,d}=pair
    const x=component.get(a),y=component.get(b)
    if(x===y)continue
    if(spine&&!pair.priority){
      const root=component.get(spine.origin)
      const side=x===root?b:y===root?a:null
      if(side){
        const branch=toward(side,spine)
        if(branch.d<d){
          if(branch.d>.08)out.push(link(side,spine,branch.p,branch.q))
          for(const v of arms)if(component.get(v)===y)component.set(v,x)
          continue
        }
      }
    }
    for(const v of arms)if(component.get(v)===y)component.set(v,x)
    if(d>.08){
      const piece=link(a,b,p,q)
      out.push(piece)
      if(!spine&&pair.priority&&d>4)spine={...arm(piece,0),origin:a}
    }
  }
  return out
}

export function prepareNetwork(edges){
  const nodes=new Map(),parts=[]
  for(const edge of edges){
    if(edge.kind!=='roads'&&edge.kind!=='rails')continue
    const c=[0,3,6,9].map(i=>[edge.pts[i],-edge.pts[i+2],edge.pts[i+1]])
    const part={edge,c,bounds:bounds(c),style:roadStyle(edge),samples:samples(c),siblings:new Set()}
    parts.push(part)
    for(const i of [0,1]){
      const id=edge.nodes?.[i]
      if(!Number.isSafeInteger(id)||id<=0)continue
      const key=edge.kind+':'+id
      if(!nodes.has(key))nodes.set(key,[])
      nodes.get(key).push(arm(part,i))
    }
  }
  // Unnamed mod assets (often a custom bridge) can interrupt a continuous
  // corridor. Carry the symbol only through unbranched chains whose two
  // approaches agree. This never infers a prefab or a lane count for data.
  const seen=new Set()
  const unknown=p=>p.edge.kind==='roads'&&/^[a-z]?[\da-f]{8}-[\da-f]{4}-/i.test(p.edge.prefab||'')
  for(const start of parts){
    if(seen.has(start)||!unknown(start))continue
    const run=new Set([start]),ends=[]
    for(const part of run){
      seen.add(part)
      for(const [i,id] of (part.edge.nodes||[]).entries()){
        const arms=nodes.get('roads:'+id)
        if(!arms||arms.length<2)continue
        const dir=arm(part,i).tangent
        const continuation=arms.filter(a=>a.piece!==part&&(arms.length===2||dot(a.tangent,dir)<-.88))
        if(continuation.length!==1)continue
        const peer=continuation[0].piece
        if(!unknown(peer))ends.push(peer.style)
        else if(arms.length===2)run.add(peer)
      }
    }
    if(ends.length===2&&ends.every(e=>e.type===ends[0].type))
      for(const part of run)part.style=ends.reduce((a,b)=>a.width<=b.width?a:b)
  }
  const joins=[]
  for(const arms of nodes.values()){
    const links=connectors(arms)
    const pieces=[...arms.map(a=>a.piece),...links]
    if(pieces.length<=64)for(const p of pieces){
      p.siblings??=new Set()
      for(const s of pieces)if(s!==p)p.siblings.add(s)
    }
    joins.push(...links)
  }
  const all=parts.concat(joins)
  const crossings=deckCrossings(all)
  for(const p of all)delete p.samples
  return {parts,joins,crossings}
}

// Index short spans once when the snapshot changes. Compute both deck heights
// at the crossing itself. A sloping ramp may go under one road and over another.
function deckCrossings(parts){
  const cells=new Map(),out=[]
  for(const part of parts){
    const line=part.samples
    for(let i=1;i<line.length;i++){
      const a=line[i-1],b=line[i],v=sub(b,a),len=dist(a,b)
      if(len<.001)continue
      const span={a,v,len,b,part,last:i===line.length-1}
      const [l,t,r,d]=bounds([a,b]).map(k=>Math.floor(k/48))
      for(let x=l;x<=r;x++)for(let y=t;y<=d;y++){
        const key=x+','+y
        if(!cells.has(key))cells.set(key,[])
        const cell=cells.get(key)
        for(const s of cell){
          if(s.part===part||part.siblings?.has(s.part))continue
          const den=cross(v,s.v)
          if(Math.abs(den)<.0001)continue
          const delta=sub(s.a,a),ta=cross(delta,s.v)/den,tb=cross(delta,v)/den
          if(ta<0||ta>1||tb<0||tb>1)continue
          // An interior sample belongs to the following span. Otherwise a
          // crossing on two samples draws its shadow and outline four times.
          if((ta===1&&!span.last)||(tb===1&&!s.last))continue
          const p=mix(a,b,ta),q=mix(s.a,s.b,tb)
          if(Math.floor(p[0]/48)!==x||Math.floor(p[1]/48)!==y||!(Math.abs(p[2]-q[2])>=3))continue
          const [top,bottom]=p[2]>q[2]?[part,s.part]:[s.part,part]
          out.push({p:p[2]>q[2]?p:q,top,bottom,height:Math.max(p[2],q[2]),sin:Math.abs(den)/(s.len*len)})
        }
        cell.push(span)
      }
    }
  }
  return out.sort((a,b)=>a.height-b.height)
}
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
