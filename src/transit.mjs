import {cubicOf} from './spatial.mjs'
import {measureChain} from './geometry/curves.mjs'
// All route polylines use [east,south] metres. The same display model is used for
// editable proposals and read-only transit observations.
export const modes={
  bus:['Bus','#147e68'],tram:['Tram','#d94e25'],metro:['Metro','#3554b6'],train:['Train','#8446ae'],
  ferry:['Ferry','#007da7'],ship:['Shipping','#296085'],air:['Air','#894f67'],freight:['Freight','#80512f'],other:['Other','#42515c']
}
export const services={
  landmark:['Landmark','landmark','#6747a0'],health:['Health','hospital','#c62d50'],fire:['Fire','flame','#c95018'],
  police:['Police','siren','#3554a0'],education:['Education','library','#80561d'],transit:['Transit','train-front','#006c66'],
  park:['Parks','trees','#368455'],utilities:['Utilities','factory','#57645c'],cargo:['Cargo','factory','#8a4629'],
  administration:['Civic','landmark','#436578'],parking:['Parking','square-parking','#2f6394'],mail:['Mail','mail','#9b6827'],
  deathcare:['Deathcare','cross','#616377'],connection:['Outside links','move-up-right','#455764']
}
export function makeLine(type,code,name,vertices,labels,color=modes[type][1]){
  return {id:'sample-'+code,kind:'transit',name,points:vertices,transport:{type,code,color,
    cargo:type==='freight',stops:labels.map(([index,name])=>({index,name}))}}
}
export function lengthOf(points){
  let n=0
  for(let i=1;i<points.length;i++)n+=Math.hypot(points[i][0]-points[i-1][0],points[i][1]-points[i-1][1])
  return n
}
export function linesFor(s){
  return [...(s.city.transit||[]),...s.plan.features.filter(f=>f.kind==='transit'&&!['archived','declined'].includes(f.status))]
}
export function showLine(s,f){
  const l=s.layers,t=f.transport
  return l.lines&&l['type_'+t.type]!==false&&(!t.cargo||l.cargo)&&(!f.status||l[f.status])&&
    (!s.isolate||s.isolate===f.id)
}
export function stopPoints(f){
  return f.transport.stops.map(st=>({point:st.point??f.points[st.index],name:st.name,line:f}))
}
// Nearby stops share a symbol in screen space only. Records and positions survive.
export function stopGroups(stops,screen,radius){
  const cells=new Map(),groups=[],key=(i,j)=>i+':'+j
  for(const st of stops){
    const [x,y]=screen(st.point),i=Math.floor(x/radius),j=Math.floor(y/radius)
    let group
    for(let a=i-1;a<=i+1&&!group;a++)for(let b=j-1;b<=j+1&&!group;b++){
      group=cells.get(key(a,b))?.find(g=>Math.hypot(x-g.x,y-g.y)<radius)
    }
    if(!group){
      group={x,y,point:st.point,members:[],lines:new Map()}
      groups.push(group)
      const k=key(i,j)
      if(!cells.has(k))cells.set(k,[])
      cells.get(k).push(group)
    }
    group.members.push(st)
    group.lines.set(st.line.id,st.line)
  }
  return groups
}
export function placesFor(city){
  return (city.places??[]).flatMap((p,i)=>{
    const type=p.kind==='connection'?'connection':p.kind==='stop'?'transit':p.service
    if(!Object.hasOwn(services,type))return []
    return [{id:'place-'+i,point:[p.pos[0],-p.pos[2]],name:p.prefab||services[type][0],service:type,source:p}]
  })
}
// Return oriented zoning-lot corners. Unity stores a quaternion in XYZW order.
// Project the two local axes to [X,-Z]. A lot is not the building's mesh.
export function lotOutline(p){
  if(p.kind!=='building'||!p.rotation||!p.lot)return null
  const [x,y,z,w]=p.rotation,[width,depth]=p.lot,[cx,,cz]=p.pos
  const ax=1-2*(y*y+z*z),ay=2*(w*y-x*z),bx=2*(x*z+w*y),by=2*(x*x+y*y)-1
  return [[-1,-1],[1,-1],[1,1],[-1,1]].map(([a,b])=>[
    cx+4*(width*a*ax+depth*b*bx),-cz+4*(width*a*ay+depth*b*by)
  ])
}
function verifiedPath(l,points,stops){
  if(!l.path?.length||l.path.length!==points.length)return null
  const curves=[]
  let curveLength=0
  for(const [i,leg] of l.path.entries()){
    if(leg.from!==i||leg.to!==(i+1)%points.length||!leg.cubics?.length)return null
    for(const row of leg.cubics){
      if(!Array.isArray(row)||row.length!==12||!row.every(Number.isFinite))return null
      const c=cubicOf({pts:row})
      const prior=curves.at(-1)?.[3]
      if(prior&&Math.hypot(prior[0]-c[0][0],prior[1]-c[0][1])>.01)return null
      curveLength+=measureChain([c])
      curves.push(c)
    }
  }
  const start=curves[0][0],end=curves.at(-1)[3]
  if(Math.hypot(start[0]-end[0],start[1]-end[1])>.01)return null
  for(const stop of stops)stop.point=points[stop.index]
  return {curves,curveLength,savedPath:true,points:curves.map(c=>c[0]),approximate:false}
}
export function fromWaypoints(lines,places){
  return lines.filter(l=>l.waypoints.length>1).map(l=>{
    const type=Object.hasOwn(modes,l.type)?l.type:'other'
    const code=String(l.number??'?'),color=/^#[0-9a-f]{6}$/i.test(l.color)?l.color:modes[type][1]
    const stops=[]
    const points=l.waypoints.map(({pos,place},index)=>{
      if(places[place])stops.push({index,name:places[place].prefab||'Stop '+(index+1)})
      return [pos[0],-pos[2]]
    })
    const path=verifiedPath(l,points,stops)
    return {kind:'transit',id:l.id,points,approximate:true,...(path||{pathReason:l.pathReason}),name:modes[type][0]+' '+code,transport:{type,color,code,cargo:l.cargo,stops}}
  })
}
