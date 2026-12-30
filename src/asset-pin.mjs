import {sample} from './spatial.mjs'

// A floor count in the asset's own label is a clue, never a measured height.
// Ignore game levels, lot sizes, ranges and ambiguous combinations.
export function namedFloors(name=''){
  const words=String(name).replace(/([a-z])([A-Z])/g,'$1 $2').replaceAll('_',' ')
  if(/\d\s*(?:[-–/&]|to)\s*\d/i.test(words))return null
  const matches=[...words.matchAll(/(?:^|[^\d.])(\d{1,3})[ -]*(?:stor(?:ey|y|ies|eys)|floors?)\b/gi)]
  if(matches.length!==1)return null
  const n=Number(matches[0][1])
  return n>0&&n<=180?n:null
}

// The first edge is suggested frontage only when supplied explicitly.
// Reflect its endpoints around the pin so moving the pin moves all corners.
export function footprint({points:[[x,y]],assetRef:ref}){
  if(!ref?.lotCells)return null
  const {width:w,depth:d}=ref.lotCells
  const [a,b]=ref.frontageOffsetM??[[-4*w,-4*d],[4*w,-4*d]]
  return [[x+a[0],y+a[1]],[x+b[0],y+b[1]],[x-a[0],y-a[1]],[x-b[0],y-b[1]]]
}

// A shared edge is expected on attached streets. Check the normal of both
// axes of each rectangle so a rotated corner conflict is caught as well.
export function conflictingPin(pin,features){
  const outline=footprint(pin)
  if(!outline)return
  const [x,y]=pin.points[0]
  const radius=Math.hypot(outline[0][0]-x,outline[0][1]-y)
  return features.find(other=>{
    if(!other.assetRef?.lotCells||other===pin||pin.id&&other.id===pin.id||
      ['archived','declined'].includes(other.status))return false
    const [a,b]=other.points[0],{width,depth}=other.assetRef.lotCells
    if(Math.hypot(x-a,y-b)>radius+4*Math.hypot(width,depth)+.05)return false
    const second=footprint(other)
    for(const corners of [outline,second])for(let i=0;i<2;i++){
      const [[u,v],[r,t]]=[corners[i],corners[i+1]]
      const d=Math.hypot(r-u,t-v)
      const project=([px,py])=>((px-u)*(t-v)-(py-v)*(r-u))/d
      const first=outline.map(project),next=second.map(project)
      if(Math.max(...first)<=Math.min(...next)+1e-6||Math.max(...next)<=Math.min(...first)+1e-6)return false
    }
    return true
  })
}

// Selected row peers only. For disjoint rectangles the closest pair has
// at least one vertex. Test both directions for unequal depths and rotations.
export function nearestLotGap(pin,peers){
  const overlap=conflictingPin(pin,peers)
  if(overlap)return {other:overlap,overlap:true}
  const outline=footprint(pin)
  let best
  function measure(corners,edges,other,reverse){
    for(const point of corners)for(let i=0;i<edges.length;i++){
      const [x,y]=edges[i],[u,v]=edges[(i+1)%edges.length],dx=u-x,dy=v-y
      const t=Math.max(0,Math.min(1,((point[0]-x)*dx+(point[1]-y)*dy)/(dx*dx+dy*dy)))
      const q=[x+dx*t,y+dy*t],gapM=Math.hypot(point[0]-q[0],point[1]-q[1])
      if(!best||gapM<best.gapM)best={other,gapM,from:reverse?q:point,to:reverse?point:q}
    }
  }
  for(const other of peers){
    const next=footprint(other)
    if(!outline||!next||other===pin||pin.id&&other.id===pin.id||['archived','declined'].includes(other.status))continue
    measure(outline,next,other,false)
    measure(next,outline,other,true)
  }
  return best
}

// One envelope for the renderer and its picking ray. A roof here is an
// estimate. Missing lot dimensions get a marker, never a parcel boundary.
export function pinEnvelope(city,pin,zoom){
  const [x,y]=pin.points[0]
  const ground=(sample(city,'terrain',x,y)??city.seaLevel)+(sample(city,'water',x,y)||0)
  const outline=footprint(pin)
  if(outline)return {outline,base:ground-2,top:ground+2+(namedFloors(pin.assetRef.assetName)??2)*3.5}
  const r=Math.max(1.4,Math.min(36,3/zoom))
  return {outline:[[x-r,y-r],[x+r,y-r],[x+r,y+r],[x-r,y+r]],base:ground,top:ground+2+r*5}
}

export function validFrontage(ref){
  if(!ref.frontageOffsetM)return true
  if(!ref.lotCells||ref.frontageOffsetM.length!==2)return false
  const [[x,y],[a,b]]=ref.frontageOffsetM,{width,depth}=ref.lotCells
  return Math.abs(Math.hypot(x-a,y-b)-width*8)<.05&&
    Math.abs(Math.hypot(x+a,y+b)-depth*8)<.05&&
    Math.abs(Math.hypot(x,y)-Math.hypot(a,b))<.05
}

export function pinTerrain(city,pin){
  const lot=footprint(pin)
  if(!lot)return null
  const [a,b,,d]=lot
  let low=Infinity,high=-Infinity,wet=false
  const n=Math.min(16,pin.assetRef.lotCells.width*2),m=Math.min(16,pin.assetRef.lotCells.depth*2)
  for(let i=0;i<=n;i++)for(let j=0;j<=m;j++){
    const p=a.map((v,k)=>v+(b[k]-v)*i/n+(d[k]-v)*j/m)
    const h=sample(city,'terrain',...p),depth=sample(city,'water',...p)
    if(h==null||depth==null)return {unknown:true}
    low=Math.min(h,low);high=Math.max(h,high);wet||=depth>.1
  }
  return {relief:high-low,wet}
}

export function memberRef(a,p){
  return {packageId:p?.id??a.packageId,version:p?.version??a.version,assetId:p?a.id:a.assetId,
    packageName:p?.name??a.packageName,assetName:a.name,lotCells:a.lotCells??undefined,
    frontageOffsetM:a.frontageOffsetM}
}
