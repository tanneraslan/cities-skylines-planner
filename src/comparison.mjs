import {cubicOf,extents} from './spatial.mjs'

// Exported map-space curves lack a vertical profile. Index BOTH ends to
// support reversed geometry, but consume each matching record just once.
function compareKind(city,kind,reference) {
  const saved=city.network.filter(e=>e.kind===kind).map(cubicOf)
  const seen=new Set(),buckets=new Map(),differences=[]
  let budget=2000000
  for(const [index,curve] of saved.entries()){
    const keys=new Set([curve[0],curve[3]].map(([x,y])=>Math.floor(x)+','+Math.floor(y)))
    for(const key of keys){
      if(!buckets.has(key))buckets.set(key,[])
      buckets.get(key).push(index)
    }
  }
  function find(curve){
    const [x,y]=curve[0]
    for(let i=-1;i<=1;i++)for(let j=-1;j<=1;j++){
      const bucket=buckets.get((Math.floor(x)+i)+','+(Math.floor(y)+j))
      for(const k of bucket??[]){
        if(--budget<0)throw Error('Too many coincident network controls to compare reliably.')
        if(seen.has(k))continue
        const match=reverse=>curve.every(([a,b],p)=>{
          const [u,v]=saved[k][reverse?3-p:p]
          return Math.hypot(a-u,b-v)<=.03
        })
        if(match(false)||match(true))return k
      }
    }
    return -1
  }
  const add=(curve,side)=>differences.push({kind,side,cubics:[curve],bounds:extents(curve)})
  for(const curve of reference){
    const k=find(curve)
    if(k>=0)seen.add(k)
    else add(curve,'export')
  }
  saved.forEach((c,i)=>{if(!seen.has(i))add(c,'save')})
  return {kind,matched:seen.size,reference:reference.length,saved:saved.length,differences}
}

export function compareNetworks(city,reference){
  const groups=['roads','rails'].map(kind=>compareKind(city,kind,reference[kind]))
  const count=key=>groups.reduce((n,g)=>n+g[key],0)
  if(reference.alias && (count('matched')<10||count('matched')<.5*Math.min(count('saved'),count('reference'))))
    throw Error('Too few matching streets and rails to establish alignment with the earlier city name.')
  return {groups,index:-1,differences:groups.flatMap(g=>g.differences),warnings:reference.warnings}
}
