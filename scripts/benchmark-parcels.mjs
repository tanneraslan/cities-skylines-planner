// Run offline by default. Add --download once to cache public OSM extracts.
import {mkdirSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {detectFrontages} from '../src/frontages.mjs'
import {planBlock} from '../src/block-plan.mjs'
import {samples,extract,streetSample,edge} from './street-samples.mjs'
import {extents,intersects} from '../src/spatial.mjs'

const dir=process.argv[2]
if(!dir||dir.startsWith('-'))throw Error('Supply a local cache directory, optionally followed by --download.')
mkdirSync(dir,{recursive:true})
const sets={
  row:[[1,2],[1,3],[1,4],[2,3],[2,4]],
  flats:[[1,3],[1,4],[2,3],[2,4],[2,5],[3,4]],
  houses:[[2,3],[2,4],[2,5],[3,4],[3,5]],
  core:[[2,2],[2,3],[3,3],[3,4],[4,4],[5,4],[5,5]]
}
function portfolio(type){
  return sets[type==='court'?'houses':type].map(([width,depth],i)=>({
    assetId:'pdx_mods:10:'+String(i).padStart(24,'0'),packageId:'pdx_mods:10',packageName:'Test',version:'1',
    name:(type==='core'?'Shop':'House')+' '+i,lotCells:{width,depth},facets:type==='row'?{housing:'row'}:{}
  }))
}

// Buildings are withheld until scoring. Street titles only identify the
// generated fronts, and never affect the choice of lots.
function generate({city,plan,type},points){
  const assets=portfolio(type)
  const {zones}=detectFrontages(city,plan,{points,pattern:type==='row'?'rows':'auto',depth:type==='row'?4:5})
  const lots=[]
  const nearby=[]
  for(const [variant,{start,end,side,depth,polygon,name}] of zones.entries()){
    const row=planBlock(city,plan,{start,end,side,depth,polygon,variant,nearby:nearby.slice(-128)},assets)
    nearby.push(...row.lots.map(l=>l.assetId))
    const curb=edge(start,end)
    for(const l of row.lots)lots.push({poly:l.outline,center:curb.at(l.offsetM+l.spanM/2,0),name,
      front:[curb.at(l.offsetM,0),curb.at(l.offsetM+l.spanM,0)]})
  }
  return lots
}

// Count occupied 8 m intervals on each street face. Share is measured in
// occupied bins rather than building count (one mapped terrace can contain
// many homes). At a turnaround compare the two sides of its final approach.
function coverage({axis,sides},houses){
  const bins=new Set(),counts=new Map()
  let addressed=0,capacity=0
  const faces=axis?[sides[0],sides[0]]:sides
  for(const f of faces)capacity+=Math.ceil(f.length/8)
  for(const h of houses){
    const matching=h.name?sides.filter(s=>s.name===h.name&&s.dist(h.center)<55):[]
    if(matching.length)addressed++
    const options=matching.length?matching:sides
    const ref=options.reduce((a,b)=>a.dist(h.center)<=b.dist(h.center)?a:b)
    const right=axis&&(axis.b[0]-axis.a[0])*(h.center[1]-axis.a[1])>(axis.b[1]-axis.a[1])*(h.center[0]-axis.a[0])
    for(const [i,s] of faces.entries()){
      if(axis?i!==Number(right):s!==ref&&(!s.name||s.name!==ref.name||s.dist(h.center)>55))continue
      const us=h.poly.map(s.along)
      const lo=Math.max(0,Math.min(...us)),hi=Math.min(s.length,Math.max(...us))
      for(let j=Math.floor(lo/8);j*8<hi;j++){
        const overlap=Math.min(hi,j*8+8)-Math.max(lo,j*8)
        if(overlap<Math.min(2,(s.length-j*8)/2))continue
        const id=i+':'+j
        if(bins.has(id))continue
        bins.add(id)
        const key=axis?i:s.name??i
        counts.set(key,(counts.get(key)??0)+1)
      }
    }
  }
  return {counts,bins,capacity,addressed}
}

function compare(site,lots){
  const a=coverage(site,site.observed),b=coverage(site,lots)
  const common=[...a.bins].filter(k=>b.bins.has(k)).length
  let alignment=0
  for(const [street,n] of a.counts)alignment+=Math.min(n/a.bins.size,(b.counts.get(street)??0)/Math.max(1,b.bins.size))
  return {id:site.id,observed:site.observed.length,generated:lots.length,addresses:a.addressed,
    actual:a.bins.size/a.capacity,fill:b.bins.size/a.capacity,error:Math.abs(a.bins.size-b.bins.size)/a.capacity,alignment,
    overlap:common/Math.max(1,a.bins.size+b.bins.size-common)}
}

const rows=[],report={}
function summary(key,list){
  if(!list.length)throw Error('No comparable sites in '+key)
  const sum=k=>list.reduce((n,r)=>n+r[k],0)
  const pct=k=>+(100*sum(k)/list.length).toFixed(1)
  return {key,sites:list.length,observed:sum('observed'),generated:sum('generated'),addresses:sum('addresses'),
    actual:pct('actual'),fill:pct('fill'),error:pct('error'),alignment:pct('alignment'),overlap:pct('overlap')}
}
for(const key in samples){
  const data=await extract(dir,key,process.argv.includes('--download'))
  const sample=streetSample(key,data)
  const list=sample.sites.map(site=>{
    const lots=generate(sample,site.points).filter(h=>!site.axis||site.axis.name===h.name)
    const stats=compare(site,lots)
    if(process.argv.includes('--maps')){
      const bounds=extents(site.points)
      const roads=sample.city.network.map(({pts,width})=>({line:[[pts[0],-pts[2]],[pts[9],-pts[11]]],width}))
        .filter(r=>intersects(bounds,extents(r.line)))
      stats.map={points:site.points,roads,streets:[...new Set(site.sides.map(s=>s.name).filter(Boolean))],
        buildings:site.observed.map(h=>h.poly),lots}
    }
    return stats
  })
  rows.push(...list)
  report[key]={date:data.osm3s.timestamp_osm_base,sites:list,summary:summary(key,list)}
}
console.table([...Object.values(report).map(r=>r.summary),summary('total',rows)])
writeFileSync(join(dir,'metrics.json'),JSON.stringify(report,null,2))
console.log('Map data © OpenStreetMap contributors, ODbL https://www.openstreetmap.org/copyright')
