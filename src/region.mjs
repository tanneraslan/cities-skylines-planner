import { cubicOf, extents, inside, intersects, sample } from './spatial.mjs'
import { distance, lerp, subdivide } from './geometry/curves.mjs'
import { lotOutline } from './transit.mjs'
import { zoningRuns } from './zoning.mjs'

const eps = 1e-7
const cross = (a,b,c) => (b[0]-a[0])*(c[1]-a[1]) - (b[1]-a[1])*(c[0]-a[0])
const boundsOf = (a,b) => [Math.min(a[0],b[0]), Math.min(a[1],b[1]), Math.max(a[0],b[0]), Math.max(a[1],b[1])]
const clamp = t => Math.min(1,Math.max(0,t))
const label = s => String(s || 'unknown').slice(0,120)
const count = (map,key,n=1) => map.set(key,(map.get(key)??0)+n)

export function selection(city,input) {
  const bbox = Array.isArray(input)
  let raw
  if (bbox) {
    const [x,y,u,v] = input
    if (input.length!==4 || !(x<u && y<v)) throw Error('Use [left, top, right, bottom] with positive dimensions.')
    raw = [[x,y],[u,y],[u,v],[x,v]]
  } else {
    if (input?.kind!=='area' || ['declined','archived'].includes(input.status)) throw Error('Choose a current area drawing.')
    raw = input.points
  }
  if (!Array.isArray(raw) || raw.length>3000) throw Error('Invalid region outline.')
  const points=[]
  for (const p of raw) {
    if (!Array.isArray(p) || p.length!==2 || !p.every(Number.isFinite) || !inside(city,p))
      throw Error('Keep the region inside the map.')
    if (!points.length || distance(p,points.at(-1))>eps) points.push(p)
  }
  if (points.length && distance(points[0],points.at(-1))<=eps) points.pop()
  if (points.length<3 || points.length>512) throw Error('Use 3–512 vertices for a region.')
  const sides = points.map((p,i)=>[p,points[(i+1)%points.length]])
  for (const [i,[a,b]] of sides.entries()) {
    const prev = points[(i+points.length-1)%points.length]
    if (Math.abs(cross(prev,a,b))<eps && (prev[0]-a[0])*(b[0]-a[0])+(prev[1]-a[1])*(b[1]-a[1])>0)
      throw Error('The region perimeter doubles back.')
    for (let j=i+2;j<sides.length;j++) {
      if (i===0 && j===sides.length-1) continue
      const [c,d] = sides[j]
      if (intersects(boundsOf(a,b),boundsOf(c,d)) && cross(a,b,c)*cross(a,b,d)<=0 && cross(c,d,a)*cross(c,d,b)<=0)
        throw Error('Use a single region perimeter without self-intersections.')
    }
  }
  const bounds=extents(points),area=Math.abs(sides.reduce((n,[a,b])=>n+cross(points[0],a,b),0))/2
  if (area<1) throw Error('Choose a region of at least one square metre.')
  let budget=30000000
  function spend(n=1) {
    budget-=n
    if (budget<0) throw Error('Region is too complex. Select a smaller area or simplify its perimeter.')
  }
  function contains(p) {
    const [x,y]=p
    if (x<bounds[0] || x>bounds[2] || y<bounds[1] || y>bounds[3]) return false
    if (bbox) return true
    spend(sides.length)
    let within=false
    for (const [a,b] of sides) {
      if (Math.abs(cross(a,b,p))<eps && (x-a[0])*(x-b[0])<=0 && (y-a[1])*(y-b[1])<=0) return true
      if ((a[1]>y)!==(b[1]>y) && x<a[0]+(y-a[1])*(b[0]-a[0])/(b[1]-a[1])) within=!within
    }
    return within
  }
  // Positive-area overlap for an oriented lot or zone cell. Transform the
  // perimeter to unit-square space and clip each side against its interior.
  function overlaps(rect) {
    const [a,b,c,d]=rect
    if (!intersects(bounds,extents(rect))) return false
    const det=cross(a,b,d)
    if (Math.abs(det)<eps) return false
    if (contains(lerp(a,c,.5))) return true
    spend(sides.length)
    for (const [p,q] of sides) {
      let low=0,high=1
      for (const axis of [b,d]) {
        const k=axis===b?det:-det
        const start=cross(a,axis,p)/k, delta=cross(a,axis,q)/k-start
        if (Math.abs(delta)<1e-12) {
          if (start<=1e-10 || start>=1-1e-10) { high=-1; break }
        } else {
          const u=(1e-10-start)/delta,v=(1-1e-10-start)/delta
          low=Math.max(low,Math.min(u,v));high=Math.min(high,Math.max(u,v))
        }
      }
      if (low<high) return true
    }
    return false
  }
  return {bounds,area,sides,spend,contains,overlaps,bbox}
}

function terrainStats(city,region,step,flatGrade,warnings) {
  const [x,y,u,v]=region.bounds
  const dimensions=()=>[Math.max(3,Math.ceil((u-x)/step)),Math.max(3,Math.ceil((v-y)/step))]
  let [w,h]=dimensions()
  while (w*h>16384) { step*=1.25; [w,h]=dimensions() }
  const dx=(u-x)/w,dy=(v-y)/h,grid=new Array(w*h)
  let samples=0,wet=0,known=0,elevations=0,grades=0,flat=0,min=null,max=null,low=null,high=null,maxGrade=null
  for (let j=0;j<h;j++) for (let i=0;i<w;i++) {
    const p=[x+(i+.5)*dx,y+(j+.5)*dy]
    if (!region.contains(p)) continue
    samples++
    const z=city.heights && city.terrain ? sample(city,'terrain',...p) : null
    const depth=city.depths && city.water ? sample(city,'water',...p) : null
    if (z!=null) {
      elevations++
      if (min==null || z<min) { min=z;low=p }
      if (max==null || z>max) { max=z;high=p }
    }
    if (depth==null) continue
    known++
    if (depth>.1) wet++
    else if (z!=null) grid[j*w+i]=z
  }
  for (let k=0;k<grid.length;k++) {
    const z=grid[k]
    if (z==null) continue
    const slope=(a,b,d)=>a!=null && b!=null ? (b-a)/(2*d) : b!=null ? (b-z)/d : a!=null ? (z-a)/d : null
    const sx=slope(k%w===0?null:grid[k-1],k%w===w-1?null:grid[k+1],dx)
    const sy=slope(grid[k-w],grid[k+w],dy)
    if (sx==null || sy==null) continue
    const grade=100*Math.hypot(sx,sy)
    grades++
    if (grade<=flatGrade+eps) flat++
    maxGrade=Math.max(maxGrade??0,grade)
  }
  if (samples<9) warnings.push('Sparse samples near the outline. Try a smaller sample step.')
  if (known<samples || elevations<samples) warnings.push('Some terrain or water readings are missing.')
  if (!grades) warnings.push('No dry samples with both slope directions available.')
  return {samples,step:Math.max(dx,dy),min,max,low,high,relief:min==null?null:max-min,
    waterSamples:known,waterPercent:known?100*wet/known:null,flatGrade,gradeSamples:grades,
    flatPercent:grades?100*flat/grades:null,maxGrade}
}

function project(p,a,b) {
  const x=b[0]-a[0],y=b[1]-a[1]
  return clamp(((p[0]-a[0])*x+(p[1]-a[1])*y)/(x*x+y*y || 1))
}
// Locate contact or nearest approach of a short chord to a concave polygon.
function nearest(region,a,b,max) {
  if (region.contains(a)) return {distance:0,t:0}
  const end=region.contains(b)
  region.spend(region.sides.length)
  let best=end?{distance:0,t:1}:null
  const test=(t,p)=>{
    const gap=distance(lerp(a,b,t),p)
    if (gap<=max && (!best || gap<best.distance)) best={distance:gap,t}
  }
  for (const [c,d] of region.sides) {
    const x=cross(c,d,a),y=cross(c,d,b)
    if (x*y<=0 && cross(a,b,c)*cross(a,b,d)<=0 && x!==y) return {distance:0,t:clamp(x/(x-y))}
    if (!end) {
      test(0,lerp(c,d,project(a,c,d)));test(1,lerp(c,d,project(b,c,d)))
      test(project(c,a,b),c);test(project(d,a,b),d)
    }
  }
  return best
}

export function approach(region,row,reach,city) {
  const [x,y,u,v]=region.bounds,box=[x-reach,y-reach,u+reach,v+reach]
  let best=null
  function walk(c,h,depth) {
    region.spend(8)
    if (best?.distance===0 || !intersects(box,extents(c))) return
    const [a,b,d,e]=c
    if (distance(b,lerp(a,e,1/3))>.1 || distance(d,lerp(a,e,2/3))>.1 || (city && distance(a,e)>8)) {
      if (depth>=20) throw Error('Cannot resolve a region network curve.')
      const [l,r]=subdivide(c,.5),mid=(h[0]+3*h[1]+3*h[2]+h[3])/8
      walk(l,[h[0],(h[0]+h[1])/2,(h[0]+2*h[1]+h[2])/4,mid],depth+1)
      walk(r,[mid,(h[1]+2*h[2]+h[3])/4,(h[2]+h[3])/2,h[3]],depth+1)
      return
    }
    const hit=nearest(region,a,e,best?.distance??reach)
    if (!hit || best && hit.distance>=best.distance) return
    const t=hit.t,q=1-t,point=lerp(a,e,t)
    if (city) {
      const ground=sample(city,'terrain',...point)
      const deck=q**3*h[0]+3*t*q*q*h[1]+3*t*t*q*h[2]+t**3*h[3]
      if (!Number.isFinite(deck) || ground==null || Math.abs(deck-ground)>4) return
      if (city.depths && city.water && sample(city,'water',...point)>.1) return
    }
    best={distance:hit.distance,point}
  }
  walk(cubicOf(row),[1,4,7,10].map(i=>row.pts[i]),0)
  return best
}

export function inspectRegion(city,input,{step=8,flatGrade=3,reach=250,limit=8}={}) {
  if (!Number.isFinite(step) || step<.25 || !Number.isFinite(flatGrade) || flatGrade<0 ||
      !Number.isFinite(reach) || reach<0 || reach>5000 || !Number.isInteger(limit) || limit<0 || limit>50)
    throw Error('Use a step of at least 0.25 m, nonnegative flat grade, reach of 0–5000 m and limit of 0–50.')
  const region=selection(city,input),warnings=[]
  const terrain=terrainStats(city,region,step,flatGrade,warnings)
  const access={road:null,rail:null,reach}
  if (!city.heights || !city.terrain || !city.network) warnings.push('Saved approach data is unavailable.')
  else for (const [i,row] of city.network.entries()) {
    region.spend()
    const k=row.kind==='roads'?'road':row.kind==='rails'?'rail':null
    if (!k || access[k]?.distance===0) continue
    if (k==='road'?/highway|freeway|motorway|ramp|pedestrian|footpath/i.test(row.prefab):/tram|subway|metro/i.test(row.prefab)) continue
    const hit=approach(region,row,access[k]?.distance??reach,city)
    if (hit && (!access[k] || hit.distance<access[k].distance)) access[k]={...hit,id:'base-'+i,prefab:label(row.prefab)}
  }
  const buildings=city.places?{count:0,pointOnly:0,examples:[]}:null
  const services=new Map(),types=new Map()
  for (const [i,p] of (city.places??[]).entries()) {
    region.spend(4)
    if (p.kind!=='building') continue
    const lot=p.lot?.every(n=>n>0)?lotOutline(p):null,point=[p.pos[0],-p.pos[2]]
    if (lot?!region.overlaps(lot):!region.contains(point)) continue
    buildings.count++
    if (!lot) buildings.pointOnly++
    count(services,label(p.service))
    if (buildings.examples.length<limit) buildings.examples.push({id:'place-'+i,point,prefab:label(p.prefab),service:label(p.service),basis:lot?'lot':'point'})
  }
  if (buildings) buildings.byService=Object.fromEntries(services)
  const zoning=city.zoning?{cells:0}:null
  for (const {points,zone,count:n} of zoningRuns(city.zoning)) {
    region.spend(4)
    if (!intersects(region.bounds,extents(points))) continue
    if (region.bbox && points.every(region.contains)) {
      zoning.cells+=n
      count(types,label(zone?.kind),n)
      continue
    }
    const [a,b,c,d]=points
    for (let i=0;i<n;i++) {
      region.spend(8)
      const p=i/n,q=(i+1)/n
      if (!region.overlaps([lerp(a,b,p),lerp(a,b,q),lerp(d,c,q),lerp(d,c,p)])) continue
      zoning.cells++
      count(types,label(zone?.kind))
    }
  }
  if (zoning) zoning.byKind=Object.fromEntries(types)
  const utilities=city.utilities?{power:0,pipe:0,examples:[]}:null
  for (const row of city.utilities??[]) {
    if (row.kind!=='power' && row.kind!=='pipe') continue
    const hit=approach(region,row,0)
    if (!hit) continue
    utilities[row.kind]++
    if (utilities.examples.length<limit) utilities.examples.push({kind:row.kind,point:hit.point,prefab:label(row.prefab)})
  }
  if (!buildings || !zoning || !utilities) warnings.push('Missing observation layers are unknown.')
  warnings.push('Approach distances are approximate. Confirm access, obstructions and utility capacity in game.')
  return {bounds:region.bounds,area:region.area,terrain,access,buildings,zoning,utilities,warnings}
}
