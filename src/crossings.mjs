import { compileProfile } from './geometry/profile.mjs'
import { checkChain, distance, evaluate, lerp, subdivide, table } from './geometry/curves.mjs'
import { cubicOf, extents, intersects, sample } from './spatial.mjs'

const EPS=1e-7, edgeMargin=.1, rayLength=.05, mergeDistance=.01, cell=64
const line=f=>f?.kind==='road'||f?.kind==='rail'
const sub=(a,b)=>[a[0]-b[0],a[1]-b[1]]
const cross=(a,b)=>a[0]*b[1]-a[1]*b[0]
const clamp=t=>Math.min(1,Math.max(0,t))
const tooLarge=()=>{throw Error('Crossing check too large. Select a shorter route.')}

function chord(route,a,b,s,end,work,t0,t1) {
  if (++work.chords>200000) tooLarge()
  route.segments.push({a,b,s,end,t0,t1,delta:sub(b,a),bounds:extents([a,b])})
  route.length=end
}

function planned(city,f,work) {
  checkChain(f.cubics)
  const route={id:f.id,segments:[],length:0}
  for(const cubic of f.cubics) {
    const rows=table(cubic),offset=route.length
    if(rows.at(-1).distance<=EPS) continue
    for(let i=1;i<rows.length;i++){
      const prev=rows[i-1],next=rows[i],span=next.distance-prev.distance
      const n=Math.max(1,Math.ceil(span/48))
      for(let j=0;j<n;j++) {
        chord(route,lerp(prev.point,next.point,j/n),lerp(prev.point,next.point,(j+1)/n),
          offset+prev.distance+span*j/n,offset+prev.distance+span*(j+1)/n,work)
      }
    }
    // Maintain exactly the same per-cubic offsets as verticalProfile.
    route.length=offset+rows.at(-1).distance
  }
  if(route.length<=EPS) throw Error('A crossing check needs a route with positive length.')
  const profile=f.design?compileProfile(route.length,f.design):null
  route.height=(s,p)=>{
    if(profile) return profile.at(Math.max(0,Math.min(s,route.length))).height
    if((f.mode??'ground')!=='ground' || !city.heights || !city.terrain) return null
    if(city.depths && city.water && sample(city,'water',...p)>.1) return null
    return sample(city,'terrain',...p)
  }
  route.source=profile?'design':(f.mode??'ground')==='ground'?'terrain':'no profile'
  return route
}

// Saved cubics have four absolute game Y elevations. Preserve parameter
// brackets even when the horizontal curve is straight with uneven handles.
function saved(id,curve,pts,work) {
  const route={id,segments:[],length:0,source:'saved curve'}
  function split(c,t0,t1,level) {
    const [a,b,d,e]=c, span=distance(a,e)
    const excess=distance(a,b)+distance(b,d)+distance(d,e)-span
    const deviation=p=>span>EPS?Math.abs(cross(sub(p,a),sub(e,a)))/span:distance(p,a)
    if(span>48 || excess>1e-5*Math.max(1,span) || deviation(b)>.005 || deviation(d)>.005) {
      if(level>=20) tooLarge()
      const [left,right]=subdivide(c,.5),mid=(t0+t1)/2
      split(left,t0,mid,level+1)
      split(right,mid,t1,level+1)
    } else if(span>EPS) chord(route,a,e,route.length,route.length+span,work,t0,t1)
  }
  split(curve,0,1,0)
  const h=[pts[1],pts[4],pts[7],pts[10]]
  route.height=(_s,_p,target,focus)=>{
    if(!h.every(Number.isFinite)) return null
    const side=t=>cross(focus.delta,sub(evaluate(curve,t),focus.a))
    let lo=target.t0,hi=target.t1
    const initial=side(lo)
    if(Math.abs(initial)<1e-10) hi=lo
    else if(Math.abs(side(hi))<1e-10) lo=hi
    else for(let i=0;i<36;i++) {
      const mid=(lo+hi)/2
      if(side(mid)*initial>0) lo=mid
      else hi=mid
    }
    const t=(lo+hi)/2,u=1-t
    return u**3*h[0]+3*t*u*u*h[1]+3*t*t*u*h[2]+t**3*h[3]
  }
  return route
}

function cells([left,top,right,bottom],visit) {
  if(![left,top,right,bottom].every(n=>Number.isSafeInteger(Math.floor(n/cell)))) tooLarge()
  for(let x=Math.floor(left/cell);x<=Math.floor(right/cell);x++)
    for(let y=Math.floor(top/cell);y<=Math.floor(bottom/cell);y++) visit(x+','+y)
}

function pointAt(route,s) {
  const list=route.segments
  let lo=0,hi=list.length-1
  while(lo<hi) {
    const mid=(lo+hi)>>>1
    if(list[mid].end<s) lo=mid+1
    else hi=mid
  }
  const seg=list[lo]
  return lerp(seg.a,seg.b,clamp((s-seg.s)/(seg.end-seg.s)))
}

// At knots a route can touch and turn back. The four local rays must
// alternate by route around the contact for an interior crossing.
function transverse(a,s,b,t,p,before=pointAt(b,t-rayLength),after=pointAt(b,t+rayLength)) {
  const rays=[]
  for(const [route,tip] of [[a,pointAt(a,s-rayLength)],[a,pointAt(a,s+rayLength)],[b,before],[b,after]]) {
    const [x,y]=sub(tip,p)
    if(Math.hypot(x,y)<EPS) return false
    rays.push({route,angle:Math.atan2(y,x)})
  }
  rays.sort((i,j)=>i.angle-j.angle)
  return rays.every((q,i)=>{
    const next=rays[(i+1)%4]
    return next.route!==q.route && Math.abs(Math.sin(next.angle-q.angle))>1e-5
  })
}

// A split saved route has two endpoint rays at its shared node. Keep the
// original edge geometry and ID, and borrow the missing ray from a sibling.
function indexEnds(nodes,target,row) {
  target.ends=[0,1].map(side=>{
    const id=row.nodes?.[side]
    if(id==null) return null
    const key=row.kind+':'+id
    if(!nodes.has(key)) nodes.set(key,{arms:[],seen:new Map()})
    const node=nodes.get(key),point=side?target.segments.at(-1).b:target.segments[0].a
    const arm={target,side,node,point,height:row.pts[side?10:1]}
    node.arms.push(arm)
    return arm
  })
}

function coincident(a,b) {
  return distance(a.point,b.point)<=mergeDistance &&
    (!Number.isFinite(a.height) || !Number.isFinite(b.height) || Math.abs(a.height-b.height)<=.5+EPS)
}

function continuation(focus,s,target,t,p,work) {
  const side=t>target.length/2?1:0
  const arm=target.ends?.[side]
  if(!arm) return null
  const offset=side?target.length-t:t,dir=side?-1:1
  const inward=pointAt(target,t+dir*rayLength)
  for(const peer of arm.node.arms) {
    if(++work.comparisons>2000000) tooLarge()
    if(arm===peer || !coincident(arm,peer)) continue
    const remaining=rayLength-offset
    const outward=remaining<=0?pointAt(target,t-dir*rayLength):
      pointAt(peer.target,peer.side?peer.target.length-remaining:remaining)
    if(transverse(focus,s,target,t,p,inward,outward)) return arm
  }
  return null
}

function seenAtNode(arm,s,work) {
  // A focus can visit a node repeatedly. Deduplicate by station as well as
  // node identity, with neighbouring buckets for roundoff at cell boundaries.
  const {seen}=arm.node,bucket=Math.floor(s/mergeDistance)
  for(let k=bucket-1;k<=bucket+1;k++) for(const hit of seen.get(k)??[]) {
    if(++work.comparisons>2000000) tooLarge()
    if(Math.abs(hit.s-s)<mergeDistance && coincident(arm,hit.arm)) return true
  }
  if(!seen.has(bucket)) seen.set(bucket,[])
  seen.get(bucket).push({arm,s})
  return false
}

function classify(a,b,designHeight,targetHeight,clearance) {
  if(designHeight===null || targetHeight===null) return {
    status:'unknown',separation:null,message:'Missing elevation. Add a vertical profile or check the saved geometry.'
  }
  const separation=Math.abs(designHeight-targetHeight)
  const sources=' ('+a.source+' vs '+b.source+'). '
  const relative='Focus is '+separation.toFixed(2)+' m '+(designHeight>=targetHeight?'above':'below')+' the target'+sources
  if(separation<=.5+EPS) return {status:'at-grade',separation,
    message:'Near-level crossing'+sources+'Check for a conflict or an intended junction. Connectivity is unconfirmed.'}
  if(separation+EPS<clearance) return {status:'insufficient',separation,
    message:relative+'Below the '+clearance+' m centreline target.'}
  return {status:'separated',separation,message:relative+'Verify structural depth and the usable clearance.'}
}

export function inspectCrossings(city,features,{focusId,clearance=5,limit=50}={}) {
  if(!Number.isFinite(clearance) || clearance<0 || !Number.isInteger(limit) || limit<1 || limit>1000)
    throw Error('Use a nonnegative clearance and a result limit of 1–1000.')
  const f=features.find(v=>v.id===focusId)
  if(!line(f) || !f.cubics?.length || ['archived','declined'].includes(f.status))
    throw Error('Select a current road or rail alignment.')
  const work={chords:0,comparisons:0,raw:0}
  const focus=planned(city,f,work),bounds=extents(f.cubics.flat()),grid=new Map(),hits=[]
  for(const a of focus.segments) cells(a.bounds,key=>{
    if(!grid.has(key)) grid.set(key,[])
    grid.get(key).push(a)
  })
  function check(target) {
    const found=[]
    for(const b of target.segments) {
      const candidates=new Set()
      cells(b.bounds,key=>{
        for(const a of grid.get(key)??[]){
          if(++work.comparisons>2000000) tooLarge()
          if(intersects(a.bounds,b.bounds)) candidates.add(a)
        }
      })
      for(const a of candidates) {
        const den=cross(a.delta,b.delta)
        if(Math.abs(den)<=1e-5*(a.end-a.s)*(b.end-b.s)) continue
        const gap=sub(b.a,a.a)
        const u=cross(gap,b.delta)/den,v=cross(gap,a.delta)/den
        if(u< -EPS || v< -EPS || u>1+EPS || v>1+EPS) continue
        const s=a.s+clamp(u)*(a.end-a.s), t=b.s+clamp(v)*(b.end-b.s)
        if(Math.min(s,focus.length-s)<=edgeMargin) continue
        const p=lerp(a.a,a.b,clamp(u))
        const margin=Math.min(t,target.length-t)
        let arm
        if(margin<=edgeMargin) {
          arm=continuation(focus,s,target,t,p,work)
          if(!arm) continue
        } else if(!transverse(focus,s,target,t,p)) continue
        if(++work.raw>20000) tooLarge()
        found.push({s,t,p,a,b,arm:margin<mergeDistance?arm:null})
      }
    }
    found.sort((x,y)=>x.s-y.s||x.t-y.t)
    let last
    for(const {s,t,p,a,b,arm} of found) {
      if(last && Math.abs(s-last.s)<mergeDistance && Math.abs(t-last.t)<mergeDistance) continue
      if(arm && seenAtNode(arm,s,work)) continue
      last={s,t}
      const designHeight=focus.height(s,p),targetHeight=target.height(t,p,b,a)
      hits.push({point:p,distance:s,targetId:target.id,designHeight,targetHeight,
        ...classify(focus,target,designHeight,targetHeight,clearance)})
    }
  }
  const nodes=new Map(),savedTargets=[]
  const pad=edgeMargin+mergeDistance
  const nearby=[bounds[0]-pad,bounds[1]-pad,bounds[2]+pad,bounds[3]+pad]
  for(const [i,row] of city.network.entries()) {
    if(!['roads','rails'].includes(row.kind)) continue
    const curve=cubicOf(row)
    if(!curve.flat().every(Number.isFinite)) throw Error('Invalid saved network coordinates.')
    const box=extents(curve)
    if(!intersects(nearby,box)) continue
    const target=saved('base-'+i,curve,row.pts,work)
    if(!target.segments.length) continue
    indexEnds(nodes,target,row)
    if(intersects(bounds,box)) savedTargets.push(target)
  }
  for(const target of savedTargets) check(target)
  for(const other of features) {
    if(other.status!=='accepted' || !line(other) || !other.cubics?.length ||
      other.id===focusId || other.id===f.sourceId) continue
    if(intersects(bounds,extents(other.cubics.flat()))) check(planned(city,other,work))
  }
  hits.sort((a,b)=>a.distance-b.distance||a.targetId.localeCompare(b.targetId))
  return {total:hits.length,crossings:hits.slice(0,limit)}
}
