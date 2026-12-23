import {analyzeRoute} from './geometry/index.mjs'
import {sample} from './spatial.mjs'

// Minimum maximum absolute earthwork depth on a sampled longitudinal profile.
// Reachable heights form an interval at each station. Intersect in both directions.
// The midpoint of the two Lipschitz envelopes is a witness, not a finished design.
export function gradeEnvelope(rows,{limit=.95,start=rows[0]?.elevation,end=rows.at(-1)?.elevation}={}){
  if(rows.length<2||!Number.isFinite(start)||!Number.isFinite(end)||!Number.isFinite(limit)||limit<=0)throw Error('Missing endpoints or grade limit.')
  const n=rows.length,last=n-1
  const rise=rows.map(({distance,elevation},i)=>{
    if(!Number.isFinite(elevation)||!Number.isFinite(distance)||(i&&distance<=rows[i-1].distance))throw Error('Need ordered samples with known elevations.')
    return i?limit*.01*(distance-rows[i-1].distance):0
  })
  const length=rows[last].distance-rows[0].distance
  const netGrade=100*(end-start)/length
  const facts={length,netGrade,limit,start,end}
  if(Math.abs(netGrade)>limit+1e-9)return {...facts,feasible:false,minimumLength:Math.abs(end-start)*100/limit}
  const lower=new Float64Array(n),upper=new Float64Array(n)
  function reach(cap){
    for(let i=0;i<n;i++){
      const a=rows[i].elevation
      lower[i]=a-cap;upper[i]=a+cap
      if(!i||i===last){
        lower[i]=Math.max(lower[i],i?end:start)
        upper[i]=Math.min(upper[i],i?end:start)
      }
      if(i){
        lower[i]=Math.max(lower[i],lower[i-1]-rise[i])
        upper[i]=Math.min(upper[i],upper[i-1]+rise[i])
      }
      if(lower[i]>upper[i]+1e-8)return false
    }
    return true
  }
  let lo=0,hi=rows.reduce((a,p)=>Math.max(a,Math.abs(p.elevation-start),Math.abs(p.elevation-end)),0)
  for(let i=0;i<40;i++){
    const mid=(lo+hi)/2
    if(reach(mid))hi=mid
    else lo=mid
  }
  if(!reach(hi))throw Error('Endpoint grade exceeds the limit.')
  for(let i=last-1;i>=0;i--){
    lower[i]=Math.max(lower[i],lower[i+1]-rise[i+1])
    upper[i]=Math.min(upper[i],upper[i+1]+rise[i+1])
  }
  let cut=null,fill=null
  const full=rows.map(({point,distance,elevation},i)=>{
    const height=(lower[i]+upper[i])/2,delta=height-elevation
    const row={point,distance,elevation,height,delta}
    if(delta< -1e-6&&(!cut||delta<cut.delta))cut=row
    if(delta>1e-6&&(!fill||delta>fill.delta))fill=row
    return row
  })
  const stride=Math.max(1,Math.ceil(n/140))
  return {...facts,feasible:true,samples:n,minPeak:hi,cut,fill,profile:full.filter((r,i)=>!(i%stride)||i===last||r===cut||r===fill)}
}
export function gradeCheck(city,feature,options){
  if(!feature?.cubics?.length)throw Error('Choose a road or rail alignment.')
  const {profile,waterLength}=analyzeRoute(feature.cubics,{elevation:(x,y)=>sample(city,'terrain',x,y),water:(x,y)=>sample(city,'water',x,y),step:5})
  return {...gradeEnvelope(profile,options),waterLength,assumptions:'Fixed endpoints, sampled centerline. No vertical transitions, water clearance, structure, soil or right-of-way constraints. Negative delta is cut, positive is fill.'}
}
