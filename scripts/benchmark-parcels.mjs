// Run offline by default. Add --download once to cache public OSM extracts.
import {mkdirSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {detectFrontages} from '../src/frontages.mjs'
import {planBlock} from '../src/block-plan.mjs'
import {sources,parcelData,parcels,compareLand} from './parcel-land.mjs'
import {extract,streetSample,edge} from './street-samples.mjs'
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

// Parcel boundaries are withheld until scoring. Street titles only identify the
// generated fronts, and never affect the choice of lots.
function generate({city,plan,type},points,narrow=false){
  const assets=portfolio(type).filter(a=>!narrow||a.lotCells.width===1)
  const {zones}=detectFrontages(city,plan,{points,pattern:type==='row'?'rows':'auto',depth:type==='row'?4:5})
  const lots=[]
  const nearby=[]
  for(const [variant,{start,end,side,depth,polygon,name}] of zones.entries()){
    const curb=edge(start,end)
    // Diagnostic only. Give narrow lots enough batches to cover a long
    // block without changing the production limit of 12 plots per request.
    let offset=0
    while(offset+8<=curb.length+1e-6){
      let stop=narrow?Math.min(curb.length,offset+96):curb.length
      if(type==='row'&&stop<curb.length&&curb.length-stop>=8&&curb.length-stop<16)stop-=8
      const row=planBlock(city,plan,{start:offset?curb.at(offset,0):start,end:stop===curb.length?end:curb.at(stop,0),
        side,depth,polygon,variant,nearby:nearby.slice(-128)},assets)
      nearby.push(...row.lots.map(l=>l.assetId))
      for(const l of row.lots)lots.push({poly:l.plot,name,
        front:[curb.at(offset+l.offsetM,0),curb.at(offset+l.offsetM+l.spanM,0)]})
      offset=stop
    }
  }
  return lots
}

const rows=[],report={},trials=[]
function summary(key,list){
  if(!list.length)throw Error('No comparable sites in '+key)
  const sum=k=>list.reduce((n,r)=>n+r[k],0)
  const pct=k=>+(100*sum(k)/list.length).toFixed(1)
  return {key,sites:list.length,parcels:sum('parcels'),lots:sum('lots'),
    splitParcels:sum('splitParcels'),mergedLots:sum('mergedLots'),
    coverage:pct('coverage'),outside:pct('outside'),overlap:pct('overlap'),divisions:pct('divisions'),
    street:sum('checkedM2')?+(100*sum('sameM2')/sum('checkedM2')).toFixed(1):null}
}
for(const [key,[source]] of Object.entries(sources)){
  const download=process.argv.includes('--download')
  const data=await extract(dir,key,download)
  const sample=streetSample(key,data)
  const land=parcels(key,await parcelData(dir,key,download),sample.project)
  const list=[]
  for(const site of sample.sites){
    const lots=generate(sample,site.points)
    const {stats,observed}=compareLand(site,land,lots)
    if(!stats.parcels)continue
    if(portfolio(sample.type).some(a=>a.lotCells.width===1)){
      const narrow=generate(sample,site.points,true)
      stats.trial=compareLand(site,land,narrow).stats
      if(process.argv.includes('--maps'))stats.trial.plots=narrow
    }
    if(process.argv.includes('--maps')){
      const bounds=extents(site.points)
      const roads=sample.city.network.map(({pts,width})=>({line:[[pts[0],-pts[2]],[pts[9],-pts[11]]],width}))
        .filter(r=>intersects(bounds,extents(r.line)))
      stats.map={points:site.points,roads,streets:[...new Set(site.sides.map(s=>s.name).filter(Boolean))],
        parcels:observed.map(p=>p.rings),lots}
    }
    list.push(stats)
  }
  rows.push(...list)
  if(list[0].trial)trials.push(summary(key,list.map(s=>s.trial)))
  report[key]={source,date:data.osm3s.timestamp_osm_base,sites:list,summary:summary(key,list)}
}
console.table([...Object.values(report).map(r=>r.summary),summary('total',rows)])
console.log('8 m frontage experiment, batched independently of production defaults')
console.table(trials)
writeFileSync(join(dir,'land.json'),JSON.stringify(report))
console.log('Parcel sources listed in land.json. Street data © OpenStreetMap contributors, ODbL https://www.openstreetmap.org/copyright')
