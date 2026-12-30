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
