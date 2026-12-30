// Saved centerlines crossing an open polygon interior. This is deliberately
// planar. We cannot infer a building envelope, legal access or a deck collision.
import {cubicOf,extents,intersects,sample} from './spatial.mjs'
import {distance,lerp,table} from './geometry/curves.mjs'
import {footprint,pinTerrain,validFrontage} from './asset-pin.mjs'

const EPS=1e-7
const cross=([a,b],[c,d])=>a*d-b*c
const diff=([a,b],[c,d])=>[a-c,b-d]
const dot=([a,b],[c,d])=>a*c+b*d
const round=n=>Math.round(100*n)/100
const indexes=new WeakMap()
// The planner replaces its entire saved network on import. Keep tessellation
// lazy, bounded by that array's lifetime, and independent of editable drawings.
function index(network){
  if(!indexes.has(network)){
    const lines=[]
    for(const [i,e] of network.entries()){
      if(!['roads','rails'].includes(e.kind)||e.pts?.length!==12)continue
      const c=cubicOf(e)
      lines.push({kind:e.kind,segmentId:'base-'+i,c,box:extents(c)})
    }
    indexes.set(network,lines)
  }
  return indexes.get(network)
}

export function siteOutline(f){
  if(!f?.points?.length)return null
  if(f.kind==='pin'&&f.assetRef?.lotCells&&validFrontage(f.assetRef))return footprint(f)
  if(f.kind!=='area')return null
  const points=f.points.filter((p,i,a)=>!i||distance(p,a[i-1])>EPS)
  if(points.length>1&&distance(points[0],points.at(-1))<=EPS)points.pop()
  return points
}
const edges=poly=>poly.map((a,i)=>[a,poly[(i+1)%poly.length]])
function contains(poly,[x,y]){
  let inside=false
  for(const [[a,b],[c,d]] of poly){
    const offset=(x-a)*(d-b)-(y-b)*(c-a)
    if(Math.abs(offset)<EPS&&x>=Math.min(a,c)-EPS&&x<=Math.max(a,c)+EPS&&
      y>=Math.min(b,d)-EPS&&y<=Math.max(b,d)+EPS)return false
    if((b>y)!==(d>y)&&x<a+(c-a)*(y-b)/(d-b))inside=!inside
  }
  return inside
}
function simple(poly){
  if(poly.length<3||poly.length>512||Math.abs(poly.reduce((area,[a,b])=>area+cross(a,b),0))<2)return false
  for(let i=0;i<poly.length;i++){
    const [a,b]=poly[i],u=diff(b,a),box=extents([a,b])
    for(let j=i+2;j<poly.length;j++){
      if(!i&&j===poly.length-1)continue
      const [c,d]=poly[j],v=diff(d,c)
      if(intersects(box,extents([c,d]))&&cross(u,diff(c,a))*cross(u,diff(d,a))<=0&&
        cross(v,diff(a,c))*cross(v,diff(b,c))<=0)return false
    }
  }
  return true
}

function clip(poly,a,b,paths){
  const u=diff(b,a),cuts=[0,1],length=distance(a,b)
  if(length<EPS)return 0
  for(const [c,d] of poly){
    const v=diff(d,c),w=diff(c,a),denom=cross(u,v)
    if(Math.abs(denom)<EPS){
      if(Math.abs(cross(w,u))<EPS)for(const p of [c,d]){
        const t=dot(diff(p,a),u)/dot(u,u)
        if(t>0&&t<1)cuts.push(t)
      }
      continue
    }
    const t=cross(w,v)/denom,s=cross(w,u)/denom
    if(t>0&&t<1&&s>=-EPS&&s<=1+EPS)cuts.push(t)
  }
  cuts.sort((a,b)=>a-b)
  let overlap=0
  for(let i=1;i<cuts.length;i++){
    const start=cuts[i-1],end=cuts[i]
    if(end-start<EPS||!contains(poly,lerp(a,b,(start+end)/2)))continue
    const p=lerp(a,b,start),q=lerp(a,b,end)
    if(paths.length&&distance(paths.at(-1).at(-1),p)<EPS)paths.at(-1).push(q)
    else paths.push([p,q])
    overlap+=(end-start)*length
  }
  return overlap
}

function ground(city,f,outline,poly,[x,y,r,b]){
  if(!city.heights||!city.depths||!city.water||!city.terrain)return {unknown:true}
  if(f.kind==='pin')return pinTerrain(city,f)
  let low=Infinity,high=-Infinity,wet=false
  function add(p){
    const h=sample(city,'terrain',...p),depth=sample(city,'water',...p)
    if(h==null||depth==null)return false
    low=Math.min(low,h);high=Math.max(high,h);wet||=depth>.1
    return true
  }
  for(const p of outline)if(!add(p))return {unknown:true}
  const nx=Math.min(24,Math.ceil((r-x)/4)),ny=Math.min(24,Math.ceil((b-y)/4))
  for(let i=0;i<nx;i++)for(let j=0;j<ny;j++){
    const p=[x+(i+.5)*(r-x)/nx,y+(j+.5)*(b-y)/ny]
    if(contains(poly,p)&&!add(p))return {unknown:true}
  }
  return {relief:round(high-low),wet}
}

// Nearest road centerline in front of a suggested frontage, within a 90°
// outward cone. This does not establish usable access, lane direction or grade.
function checkFront(frontage,a,b,segmentId){
  const u=diff(b,a),w=diff(frontage.midpoint,a)
  const t=Math.max(0,Math.min(1,dot(u,w)/dot(u,u)))
  const p=lerp(a,b,t),d=distance(p,frontage.midpoint)
  if(d>64||frontage.distanceM!=null&&d>=frontage.distanceM)return
  const outward=diff(frontage.midpoint,frontage.center)
  if(dot(diff(p,frontage.midpoint),outward)+EPS<d*Math.hypot(...outward)*Math.SQRT1_2)return
  Object.assign(frontage,{point:p,distanceM:d,segmentId})
}
export function siteCheck(city,f){
  const outline=siteOutline(f)
  if(!outline)return null
  const poly=edges(outline)
  if(!simple(poly))return {unknown:true,reason:'Use one simple outline with 3–512 corners and at least 1 m².'}
  if(!Array.isArray(city.network))return {unknown:true,reason:'Saved roads and railways are unavailable.'}
  const box=extents(outline),[x,y,r,b]=box
  const frontage=f.kind==='pin'&&f.assetRef.frontageOffsetM?
    {center:f.points[0],midpoint:lerp(...poly[0],.5),distanceM:null}:null
  const search=frontage?[x-64,y-64,r+64,b+64]:box
  const overlaps=[]
  let roadsM=0,railsM=0
  for(const line of index(city.network)){
    if(!intersects(search,line.box))continue
    const chunks=line.chunks??=table(line.c).map(v=>v.point)
    const paths=[]
    let length=0
    for(let i=1;i<chunks.length;i++){
      const a=chunks[i-1],b=chunks[i]
      if(frontage&&line.kind==='roads')checkFront(frontage,a,b,line.segmentId)
      if(intersects(box,extents([a,b])))length+=clip(poly,a,b,paths)
    }
    if(length<.01)continue
    if(line.kind==='roads')roadsM+=length
    else railsM+=length
    overlaps.push({segmentId:line.segmentId,kind:line.kind,lengthM:round(length),paths})
  }
  if(frontage?.distanceM!=null)frontage.distanceM=round(frontage.distanceM)
  return {snapshot:city.id,planarOnly:true,outline,terrain:ground(city,f,outline,poly,box),frontage,
    roadsM:round(roadsM),railsM:round(railsM),overlaps}
}
