import { inside, sample, cubicOf, extents, intersects } from './spatial.mjs'
import { pointOnCubic } from './geometry/index.mjs'
import { readManifest, file } from './base.mjs'
import { attachEvidence, readReviews } from './reviews.mjs'
import { scanInventory } from '../tools/inventory/index.mjs'

const cellMetres=8, eps=1e-6, reach=100
const round=n=>Number.isFinite(n)?Math.round(n*100)/100:null
const distance=([x,y],[a,b])=>Math.hypot(x-a,y-b)
const cross=([x,y],[a,b],[u,v])=>(a-x)*(v-y)-(b-y)*(u-x)
const edges=points=>points.map((p,i)=>[p,points[(i+1)%points.length]])
const compare=(a,b)=>a<b?-1:a>b?1:0
const contains=(poly,[x,y])=>{
  let inSite=false
  for (const [[a,b],[c,d]] of poly)
    if ((b>y)!==(d>y) && x<a+(c-a)*(y-b)/(d-b)) inSite=!inSite
  return inSite
}

function sitePolygon(city,feature) {
  if (feature?.kind!=='area' || !Array.isArray(feature.points) || ['declined','archived'].includes(feature.status))
    throw Error('Select a current area drawing to test a site.')
  const points=[]
  for (const p of feature.points) {
    if (!Array.isArray(p) || p.length!==2 || !p.every(Number.isFinite) || !inside(city,p))
      throw Error('Keep the site within the map.')
    if (!points.length || distance(points.at(-1),p)>eps) points.push(p)
  }
  if (points.length>1 && distance(points[0],points.at(-1))<eps) points.pop()
  if (points.length<3 || points.length>512) throw Error('Use a simple site outline with 3–512 vertices.')
  const segments=edges(points)
  for (let i=0;i<segments.length;i++) {
    const [a,b]=segments[i]
    for (let j=i+2;j<segments.length;j++) {
      if (i===0 && j===segments.length-1) continue
      const [c,d]=segments[j]
      if (intersects(extents([a,b]),extents([c,d])) && cross(a,b,c)*cross(a,b,d)<=0 && cross(c,d,a)*cross(c,d,b)<=0)
        throw Error('The site crosses or touches itself. Draw a single perimeter.')
    }
  }
  const area=Math.abs(segments.reduce((sum,[a,b])=>sum+cross([0,0],a,b),0))/2
  if (area<1) throw Error('The site needs a nonzero area.')
  return {points,segments,area}
}

// Segment clipping against the open interior. Touching a site boundary is OK.
// An inside centre and no boundary in the interior also catches narrow notches
// between corners, which a four-corner containment test would miss.
function enters(a,b,x,y,w,h) {
  let lo=0,hi=1
  for (let axis=0;axis<2;axis++) {
    const min=(axis?y:x)+eps, max=(axis?y+h:x+w)-eps
    const start=a[axis], d=b[axis]-start
    if (Math.abs(d)<eps) { if (start<min || start>max) return false }
    else {
      const u=(min-start)/d,v=(max-start)/d
      lo=Math.max(lo,Math.min(u,v))
      hi=Math.min(hi,Math.max(u,v))
      if (hi<lo) return false
    }
  }
  return true
}

// Approximate saved centre lines only. Filter raised/buried decks against the
// terrain at short chord midpoints before considering nearby surface access.
function network(city,site) {
  const [a,b,c,d]=extents(site.points), box=[a-reach,b-reach,c+reach,d+reach]
  const parts=[]
  for (const s of city.network) {
    if (!['roads','rails'].includes(s.kind)) continue
    const curve=cubicOf(s)
    if (!intersects(box,extents(curve))) continue
    const eligible=s.kind==='roads' ? !/highway|freeway|motorway|ramp|pedestrian|footpath/i.test(s.prefab)
      : /train|railway|railroad/i.test(s.prefab) && !/tram|subway|metro/i.test(s.prefab)
    const n=Math.min(4096,Math.max(1,Math.ceil(curve.slice(1).reduce((sum,q,i)=>sum+distance(q,curve[i]),0)/8)))
    let p=curve[0]
    for(let i=1;i<=n;i++){
      const q=pointOnCubic(curve,i/n), t=(i-.5)/n, u=1-t
      if (distance(p,q)>eps && intersects(box,extents([p,q]))) {
        const ground=sample(city,'terrain',(p[0]+q[0])/2,(p[1]+q[1])/2)
        const deck=u**3*s.pts[1]+3*u*u*t*s.pts[4]+3*u*t*t*s.pts[7]+t**3*s.pts[10]
        if (ground!==null && Math.abs(ground-deck)<=4) parts.push({p,q,road:s.kind==='roads',eligible})
      }
      p=q
    }
  }
  return parts
}

function frames(site,segments) {
  const angles=[0]
  for(const [a,b] of site.segments.slice().sort(([a,b],[c,d])=>distance(c,d)-distance(a,b))) {
    const angle=Math.atan2(b[1]-a[1],b[0]-a[0])
    if (angles.every(t=>Math.abs(Math.sin(2*(t-angle)))>eps)) angles.push(angle)
    if (angles.length>=3) break
  }
  return angles.flatMap(a=>[a,a+Math.PI/2]).map(theta=>{
    const c=Math.cos(theta),s=Math.sin(theta)
    const local=([x,y])=>[x*c+y*s,-x*s+y*c], world=([x,y])=>[x*c-y*s,x*s+y*c]
    const points=site.points.map(local)
    const lines=segments.map(({p,q,...rest})=>{
      const a=local(p), b=local(q)
      return {...rest,a,b,box:extents([a,b])}
    })
    return {theta,world,lines,poly:edges(points),bounds:extents(points)}
  })
}

function evaluate(city,frame,x,y,w,h,access) {
  if (!contains(frame.poly,[x+w/2,y+h/2]) || frame.poly.some(([a,b])=>enters(a,b,x,y,w,h))) return null
  const outline=[[x,y],[x+w,y],[x+w,y+h],[x,y+h]].map(frame.world)
  const center=frame.world([x+w/2,y+h/2]), issues=[]
  let road=Infinity,rail=Infinity,crossed=false,frontage
  const box=[x-reach,y-reach,x+w+reach,y+h+reach]
  for(const line of frame.lines) {
    if (!intersects(box,line.box)) continue
    const {a,b}=line
    if (enters(a,b,x,y,w,h)) { crossed=true; continue }
    if (!line.eligible) continue
    const dx=b[0]-a[0],dy=b[1]-a[1]
    if (line.road) {
      // Width edges are the two potential frontages. Require a roughly
      // parallel road and project the edge midpoint to the saved centre line.
      if (Math.abs(dx)<Math.abs(dy)) continue
      for(const sign of [-1,1]) {
        const u=x+w/2,v=sign===1?y+h:y
        const t=Math.max(0,Math.min(1,((u-a[0])*dx+(v-a[1])*dy)/(dx*dx+dy*dy)))
        const along=a[0]+t*dx-u, across=sign*(a[1]+t*dy-v)
        if (across>=0 && Math.abs(along)<=across+eps && Math.hypot(along,across)<road) {
          road=Math.hypot(along,across)
          frontage=[u,v,along,sign*across]
        }
      }
    } else {
      // Exact segment-to-rectangle distance for a disjoint straight chord.
      for(const p of [a,b])
        rail=Math.min(rail,Math.hypot(Math.max(x-p[0],0,p[0]-x-w),Math.max(y-p[1],0,p[1]-y-h)))
      for(const [u,v] of [[x,y],[x+w,y],[x+w,y+h],[x,y+h]]) {
        const t=Math.max(0,Math.min(1,((u-a[0])*dx+(v-a[1])*dy)/(dx*dx+dy*dy)))
        rail=Math.min(rail,Math.hypot(a[0]+t*dx-u,a[1]+t*dy-v))
      }
    }
  }
  let low=Infinity,high=-Infinity,depth=0,unknown=false
  const cols=Math.min(16,Math.max(2,w/cellMetres)),rows=Math.min(16,Math.max(2,h/cellMetres))
  for(let i=0;i<=cols;i++) for(let j=0;j<=rows;j++) {
    const p=frame.world([x+i*w/cols,y+j*h/rows])
    const g=sample(city,'terrain',...p),d=sample(city,'water',...p)
    if (g==null || d==null) { unknown=true;continue }
    low=Math.min(low,g);high=Math.max(high,g);depth=Math.max(depth,d)
  }
  if (crossed) issues.push('network-crosses-lot')
  if (unknown) issues.push('terrain-incomplete')
  if (depth>.1) issues.push('water-on-lot')
  if (high-low>4) issues.push('relief-over-4m')
  if (road>24) issues.push('road-frontage-unconfirmed')
  else if (road<4) issues.push('road-clearance-under-4m')
  else {
    const [u,v,du,dv]=frontage
    for (let t=.25;t<=1;t+=.25) {
      const water=sample(city,'water',...frame.world([u+t*du,v+t*dv]))
      if (water==null || water>.1) { issues.push('road-approach-uncertain'); break }
    }
  }
  if (access==='road+rail' && rail>64) issues.push('rail-proximity-unconfirmed')
  const score=Number(crossed||unknown||depth>.1)*10000+issues.length*1000+
    Math.min(road,reach)+(access==='road+rail'?Math.min(rail,reach):0)+Math.min(100,Math.max(0,high-low))
  return {score,outline,center,rotationDegrees:round((frame.theta*180/Math.PI+360)%180),
    roadDistanceM:road<=reach?round(road):null,railDistanceM:rail<=reach?round(rail):null,
    reliefM:unknown?null:round(high-low),waterDepthM:unknown?null:round(depth),
    issues,plausibility:issues.length?'check':'candidate'}
}

function layout(city,frames,w,h,access) {
  let best=null
  const starts=(min,max,span)=>max-min-span<eps?[min]:[min,(min+max-span)/2,max-span]
  for(const frame of frames) {
    const [x0,y0,x1,y1]=frame.bounds
    if(x1-x0+eps<w || y1-y0+eps<h) continue
    for(const x of starts(x0,x1,w)) for(const y of starts(y0,y1,h)) {
      const loc=evaluate(city,frame,x,y,w,h,access)
      if(loc && (!best || loc.score<best.score)) best=loc
    }
  }
  return best
}

export function matchSite(city,feature,packages,{access='road',asset='',limit=8}={}) {
  if (!['road','road+rail'].includes(access) || !Number.isInteger(limit) || limit<1 || limit>20 ||
      typeof asset!=='string' || asset.length>100) throw Error('Check the access, asset filter and result limit.')
  const site=sitePolygon(city,feature)
  const axes=frames(site,network(city,site)), needle=asset.trim().toLowerCase()
  const counts={packages:packages.length,eligiblePackages:0,buildings:0,unknownLot:0,noFit:0,skipped:0,matched:0}
  const cache=new Map(), matches=[], warnings=[]
  for(const pkg of packages) {
    if (pkg.status!=='enabled' || !pkg.installed || !pkg.enabled || !pkg.readyForReview || !pkg.version ||
        pkg.issues?.length) continue
    counts.eligiblePackages++
    for(const building of pkg.assets??[]) {
      if (building.type!=='BuildingPrefab' || !building.name.toLowerCase().includes(needle)) continue
      counts.buildings++
      const lot=building.lotCells
      if(!lot || ![lot.width,lot.depth].every(n=>Number.isInteger(n)&&n>0&&n<1024)) {
        counts.unknownLot++; continue
      }
      const width=lot.width*cellMetres, depth=lot.depth*cellMetres, key=width+'x'+depth
      if(width*depth>site.area+eps) { counts.noFit++; continue }
      if (!cache.has(key)) {
        if(cache.size>=96) { counts.skipped++; continue }
        cache.set(key,layout(city,axes,width,depth,access))
      }
      const fit=cache.get(key)
      if (!fit) { counts.noFit++; continue }
      const review=building.visualReview
      const visualReview=review?.packageId===pkg.id && review.version===String(pkg.version) &&
        review.assetId===building.id && ['in-game','asset-preview'].includes(review.scope) ? review : null
      matches.push({...fit,name:building.name,assetId:building.id,packageId:pkg.id,packageName:pkg.name,
        version:pkg.version,lotCells:lot,lotMetres:{width,depth},referencedBySave:building.referencedBySave??null,
        saveEvidence:building.saveEvidence,visualReview,placementVerified:false})
    }
  }
  if (counts.skipped) warnings.push('lot-size-budget-reached')
  if (feature.snapshot && feature.snapshot!==city.id) warnings.push('drawing-from-earlier-snapshot')
  if (counts.packages!==counts.eligiblePackages) warnings.push('packages-without-activation-or-dependency-evidence-excluded')
  counts.matched=matches.length
  matches.sort((a,b)=>a.score-b.score||Number(!!b.visualReview)-Number(!!a.visualReview)||
    Number(b.saveEvidence?.status==='group-supported')-Number(a.saveEvidence?.status==='group-supported')||
    Number(b.referencedBySave===true)-Number(a.referencedBySave===true)||compare(a.name,b.name)||compare(a.assetId,b.assetId))
  return {siteId:feature.id,areaM2:round(site.area),access,cellMetres,counts,warnings,placementVerified:false,
    matches:matches.slice(0,limit).map(({score,...rest})=>rest)}
}

export async function siteCandidates(city,feature,{query,asset='',access='road',limit=8}={}) {
  const manifest=readManifest()
  if (manifest.demo || city.demo) throw Error('Load a snapshot before checking local building packages.')
  if (city.id!==manifest.id) throw Error('Map changed. Refresh the site.')
  if (typeof query!=='string' || query.trim().length<3 || query.length>100) throw Error('Choose a specific package query of 3–100 characters.')
  sitePolygon(city,feature)
  const prefabs=manifest.prefabs?JSON.parse(file(manifest,'prefabs')):undefined
  const places=manifest.places?JSON.parse(file(manifest,'places')):undefined
  const result=await scanInventory({query,includeAssets:true,prefabs,places,originEvidence:true})
  if (readManifest().id!==manifest.id) throw Error('Map changed. Refresh the site.')
  const reviews=readReviews()
  const report=matchSite(city,feature,result.packages.map(p=>attachEvidence(p,reviews)),{asset,access,limit})
  report.warnings.push(...result.warnings)
  return report
}
