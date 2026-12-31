// Public Overpass JSON only. Keep both raw extracts and derived maps local.
import {readFileSync,writeFileSync,existsSync} from 'node:fs'
import {join} from 'node:path'
import {selection} from '../src/region.mjs'

export const samples={
  philly:['row',39.931,-75.167,39.935,-75.162],
  chicago:['flats',41.833,-87.654,41.84,-87.645],
  milwaukee:['houses',43.049,-87.998,43.055,-87.989],
  ward:['core',43.029,-87.911,43.036,-87.903],
  boston:['row',42.338,-71.083,42.344,-71.073],
  pittsburgh:['core',40.438,-80.005,40.443,-79.995],
  naperville:['court',41.719,-88.17,41.733,-88.153],
  waukesha:['court',43.007,-88.268,43.02,-88.252],
  baltimore:['row',39.277,-76.585,39.283,-76.576],
  detroit:['core',42.331,-83.051,42.338,-83.042],
  buffalo:['flats',42.928,-78.875,42.935,-78.865]
}

export async function extract(dir,key,download){
  const path=join(dir,key+'.json')
  if(!existsSync(path)&&download){
    const [type,...bounds]=samples[key]
    const bulbs=type==='court'?'node[highway=turning_circle]('+bounds+');':''
    const query='[out:json][timeout:20];('+bulbs+'way[highway]('+bounds+');way[building]('+bounds+'););out geom;'
    const response=await fetch('https://overpass-api.de/api/interpreter?data='+encodeURIComponent(query),{
      headers:{'User-Agent':'CitiesSkylinesPlanner/0.1 (https://github.com/tanneraslan/cities-skylines-planner)'},
      signal:AbortSignal.timeout(35000)
    })
    if(!response.ok)throw Error(key+' Overpass '+response.status)
    const raw=await response.text(),data=JSON.parse(raw)
    if(data.remark||!data.elements?.length)throw Error(data.remark||'No map data')
    writeFileSync(path,raw,{flag:'wx'})
    await new Promise(resolve=>setTimeout(resolve,2000))
  }
  const data=JSON.parse(readFileSync(path,'utf8'))
  if(data.remark)throw Error(data.remark)
  return data
}

export const distance=([x,y],[u,v])=>Math.hypot(u-x,v-y)
const area=p=>p.reduce((n,[x,y],i)=>{
  const [u,v]=p[(i+1)%p.length]
  return n+(x*v-u*y)/2
},0)

export function edge(a,b,name){
  const length=distance(a,b),dx=(b[0]-a[0])/length,dy=(b[1]-a[1])/length
  const along=([x,y])=>(x-a[0])*dx+(y-a[1])*dy
  const at=(u,v)=>[a[0]+dx*u-dy*v,a[1]+dy*u+dx*v]
  return {a,b,length,name,along,at,dist:p=>distance(p,at(Math.max(0,Math.min(length,along(p))),0))}
}

// Collapse survey points only between intersections. Do not bridge disconnected
// ways or discard genuine bends just to make the test streets rectangular.
function simplify(nodes){
  for(const p of nodes.values()){
    if(p.links.size!==2)continue
    const [[a,name],[b,other]]=[...p.links]
    if(name!==other||a.links.has(b)||edge(a.p,b.p).dist(p.p)>.35)continue
    a.links.delete(p);b.links.delete(p)
    nodes.delete(p.id)
    a.links.set(b,name);b.links.set(a,name)
  }
  for(const p of nodes.values()){
    const angle=q=>Math.atan2(q.p[1]-p.p[1],q.p[0]-p.p[0])
    p.arms=[...p.links.keys()].sort((a,b)=>angle(a)-angle(b))
  }
}

// Clockwise half-edge walk in east/south metres. Reject open boundaries,
// self-touching faces and blocks clipped by the download window.
function* blocks(nodes,inside){
  for(const origin of nodes.values())for(const next of origin.arms){
    if(origin.visited.has(next))continue
    let a=origin,b=next
    const ring=[],sides=[]
    while(!a.visited.has(b)){
      a.visited.add(b)
      ring.push(a.p);sides.push(edge(a.p,b.p,a.links.get(b)))
      const c=b.arms.at(b.arms.indexOf(a)-1)
      a=b;b=c
    }
    if(a!==origin||b!==next||new Set(ring).size!==ring.length||!ring.every(inside))continue
    const m2=area(ring)
    if(m2>=1800&&m2<=48000&&ring.length<=64)yield {id:origin.id+'-'+next.id,points:ring,sides}
  }
}

// Include only mapped turnaround nodes, not arbitrary clipped road ends.
// Study both sides and the head of the final approach inside a local window.
function* courts(nodes,inside,bulbs){
  for(const id of bulbs){
    const p=nodes.get(id)
    if(!p||p.arms.length!==1)continue
    let prev=p,q=p.arms[0]
    const name=p.links.get(q)
    while(q.arms.length===2&&distance(q.p,p.p)<65){
      const r=q.arms.find(n=>n!==prev)
      if(q.links.get(r)!==name)break
      prev=q;q=r
    }
    const axis=edge(p.p,q.p,name)
    if(!name||axis.length<40)continue
    const end=Math.min(72,axis.length)
    const points=[axis.at(-42,-42),axis.at(end,-42),axis.at(end,42),axis.at(-42,42)]
    if(points.every(inside))yield {id,points,axis,sides:[edge(axis.a,axis.at(end,0),name)]}
  }
}

export function streetSample(key,data){
  const [type,s,w,n,e]=samples[key],lat=(s+n)/2,lon=(w+e)/2
  const k=111320*Math.cos(lat*Math.PI/180)
  const project=p=>[(p.lon-lon)*k,(lat-p.lat)*111320]
  const inside=([x,y])=>Math.abs(x)<(e-w)*k/2&&Math.abs(y)<(n-s)*111320/2
  const nodes=new Map(),bulbs=[],buildings=[]
  for(const {id,type:kind,tags:t={},geometry:g,nodes:ids} of data.elements){
    if(kind==='node'&&t.highway==='turning_circle')bulbs.push(id)
    if(kind!=='way'||!g?.length)continue
    if(t.building&&ids[0]===ids.at(-1)&&!['no','shed','garage','garages','carport','roof'].includes(t.building)){
      const poly=g.slice(1).map(project)
      if(Math.abs(area(poly))<35)continue
      const center=poly.reduce(([x,y],[u,v])=>[x+u/poly.length,y+v/poly.length],[0,0])
      buildings.push({poly,center,name:t['addr:street']})
    }
    if(!['residential','living_street','unclassified','tertiary','secondary','primary'].includes(t.highway)||
      t.bridge&&t.bridge!=='no'||t.tunnel&&t.tunnel!=='no')continue
    let prev
    for(const [i,id] of ids.entries()){
      if(!nodes.has(id))nodes.set(id,{id,p:project(g[i]),links:new Map(),visited:new Set()})
      const point=nodes.get(id)
      if(prev&&distance(prev.p,point.p)>.01){
        prev.links.set(point,t.name);point.links.set(prev,t.name)
      }
      prev=point
    }
  }
  simplify(nodes)
  const network=[],networkTitles=[]
  for(const a of nodes.values())for(const [b,title] of a.links){
    if(a.id>=b.id)continue
    const pts=[a.p,a.p,b.p,b.p].flatMap(([x,y])=>[x,0,-y])
    if(title)networkTitles.push({segmentIds:['base-'+network.length],title})
    network.push({kind:'roads',nodes:[a.id,b.id],pts,prefab:'Small Road',width:type==='row'?12:16})
  }
  const city={id:key,bounds:{minX:-5000,maxX:5000,minZ:-5000,maxZ:5000},network}
  const plan={snapshot:key,revision:0,features:[],networkTitles}
  const sites=[]
  for(const site of type==='court'?courts(nodes,inside,bulbs):blocks(nodes,inside)){
    const boundary=selection(city,{kind:'area',points:site.points})
    const observed=buildings.filter(h=>boundary.contains(h.center)&&(!site.axis||!h.name||site.axis.name===h.name))
    if(observed.length>=3)sites.push({...site,observed})
  }
  return {city,plan,type,sites,buildings:buildings.length,bulbs:bulbs.length}
}
