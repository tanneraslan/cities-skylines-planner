import {readFileSync,writeFileSync,existsSync} from 'node:fs'
import {join} from 'node:path'
import {samples} from './street-samples.mjs'
import {extents,intersects} from '../src/spatial.mjs'

// Only public geometry, street labels and record-type fields. Never query
// taxpayer or mailing information. Samples with no source are not scored.
export const sources={
  milwaukee:['https://lio.milwaukeecountywi.gov/arcgis/rest/services/PropertyInfo/Parcels_EagleView/MapServer/0','STREETDIR,STREETNAME,STREETTYPE'],
  philly:['https://services.arcgis.com/fLeGjb7u4uXqeF9q/arcgis/rest/services/DOR_Parcel/FeatureServer/0','stdir,stnam,stdes,status,inactdate'],
  boston:['https://gisportal.boston.gov/arcgis/rest/services/Parcels/Parcels_current/MapServer/0','poly_type'],
  waukesha:['https://gis.waukeshacounty.gov/host/rest/services/Web_Tax_Parcel/MapServer/2','PREFIX,STREETNAME,STREETTYPE,SUFFIX'],
  detroit:['https://services2.arcgis.com/qvkbeam7Wirps6zC/arcgis/rest/services/Parcels_Current/FeatureServer/0','object_id'],
  chicago:['https://gis.cookcountyil.gov/traditional/rest/services/parcelHistorical/MapServer/2024','PARCELTYPE'],
  ward:['https://milwaukeemaps.milwaukee.gov/arcgis/rest/services/property/parcels_mprop/MapServer/1','SDIR,STREET,STTYPE']
}

export async function parcelData(dir,key,download){
  const path=join(dir,key+'.geojson')
  if(!existsSync(path)&&download){
    const [url,outFields]=sources[key],[,s,w,n,e]=samples[key]
    const params=new URLSearchParams({where:'1=1',geometry:[w,s,e,n].join(','),inSR:4326,
      geometryType:'esriGeometryEnvelope',spatialRel:'esriSpatialRelIntersects',
      outFields,returnGeometry:true,outSR:4326,f:'geojson'})
    const response=await fetch(url+'/query?'+params,{signal:AbortSignal.timeout(35000)})
    if(!response.ok)throw Error(key+' parcel service '+response.status)
    const raw=await response.text()
    check(JSON.parse(raw))
    writeFileSync(path,raw,{flag:'wx'})
  }
  function check(d){
    if(!d.features?.length||d.exceededTransferLimit||d.properties?.exceededTransferLimit)
      throw Error('Incomplete parcel extract for '+key+'. Narrow the sample or check the source.')
    return d
  }
  return check(JSON.parse(readFileSync(path,'utf8')))
}

const streetCodes={north:'n',south:'s',east:'e',west:'w',street:'st',avenue:'ave',road:'rd',
  lane:'ln',court:'ct',circle:'cir',boulevard:'blvd',drive:'dr',place:'pl',parkway:'pkwy',terrace:'ter'}
const normalize=s=>(s??'').toLowerCase().match(/[a-z0-9]+/g)?.map(t=>streetCodes[t]??t).join(' ')
function street(p){
  return normalize([p.stdir??p.SDIR??p.STREETDIR??p.PREFIX,p.stnam??p.STREET??p.STREETNAME,
    p.stdes??p.STTYPE??p.STREETTYPE,p.SUFFIX].filter(Boolean).join(' '))
}

export function parcels(key,data,project){
  const unique=new Map()
  for(const {properties:p,geometry:g} of data.features){
    if(key==='boston'&&p.poly_type?.trim()!=='FEE')continue
    if(key==='chicago'&&p.PARCELTYPE!=='BaseParcel')continue
    if(key==='philly'&&(p.status!==1||p.inactdate>0))continue
    if(!g||!['Polygon','MultiPolygon'].includes(g.type))continue
    const parts=g.type==='Polygon'?[g.coordinates]:g.coordinates
    const rings=parts.flat().map(r=>r.map(([lon,lat])=>project({lon,lat})))
    if(!rings.length||rings.some(r=>r.length<4))continue
    const box=extents(rings.flat())
    // Condo tax records often repeat identical outlines. Ignore ring winding
    // and starting vertex when recognizing the same set of boundary edges.
    const signature=rings.map(r=>{
      const pts=r.map(p=>p.map(x=>Math.round(x*100)).join(','))
      return pts.slice(1).map((q,i)=>[pts[i],q].sort().join(':')).sort().join(';')
    }).sort().join('|')
    if(!unique.has(signature))unique.set(signature,{rings,box,name:street(p)})
  }
  return [...unique.values()]
}

// Rasterize each polygon by even-odd scanline spans at half-metre cell
// centers. Holes and multipart parcels stay part of the same land unit.
function canvas(points){
  const [left,top,right,bottom]=extents(points)
  const width=Math.ceil(2*(right-left)),height=Math.ceil(2*(bottom-top)),size=width*height
  if(!size||size>4000000)throw Error('Check the block projection')
  function paint(rings,write){
    const xs=[]
    const [,y0,,y1]=extents(rings.flat())
    for(let j=Math.max(0,Math.floor((y0-top)*2));j<height&&top+j/2<y1;j++){
      const y=top+(j+.5)/2
      xs.length=0
      for(const ring of rings){
        let [a,b]=ring.at(-1)
        for(const [x,v] of ring){
          if((v>y)!==(b>y))xs.push(a+(x-a)*(y-b)/(v-b))
          a=x;b=v
        }
      }
      xs.sort((a,b)=>a-b)
      const col=x=>Math.min(width,Math.max(0,Math.ceil((x-left)*2-.5)))
      for(let i=1;i<xs.length;i+=2){
        const stop=col(xs[i])
        for(let k=col(xs[i-1]);k<stop;k++)write(j*width+k)
      }
    }
  }
  return {size,paint}
}

// A cell of land is counted once even for overlapping records. Measure
// continuous land cover separately from agreement on individual divisions.
export function compareLand(site,parcels,lots){
  const {points}=site,box=extents(points)
  const {paint,size}=canvas(points)
  const mask=new Uint8Array(size),real=new Uint32Array(size),planned=new Uint32Array(size)
  let total=0
  paint([points],i=>{mask[i]=1;total++})
  const observed=[]
  for(const p of parcels){
    if(!intersects(box,p.box))continue
    const cells=[]
    paint(p.rings,i=>{if(mask[i]&&!real[i])cells.push(i)})
    if(!cells.length)continue
    observed.push(p)
    for(const i of cells)real[i]=observed.length
  }
  for(const [j,l] of lots.entries())paint([l.poly],i=>{if(mask[i])planned[i]=j+1})
  const a=new Uint32Array(observed.length+1),b=new Uint32Array(lots.length+1),pairs=new Map()
  let common=0
  for(let i=0;i<size;i++){
    if(!mask[i])continue
    const x=real[i],y=planned[i]
    a[x]++;b[y]++
    if(!x||!y)continue
    common++
    const id=x*b.length+y
    pairs.set(id,(pairs.get(id)??0)+1)
  }
  const actual=total-a[0],generated=total-b[0]
  const bestA=new Float64Array(a.length),bestB=new Float64Array(b.length)
  const lotsPerParcel=new Uint32Array(a.length),parcelsPerLot=new Uint32Array(b.length)
  let checked=0,same=0
  for(const [id,n] of pairs){
    const x=Math.floor(id/b.length),y=id%b.length
    const score=n/(a[x]+b[y]-n)
    bestA[x]=Math.max(bestA[x],score)
    bestB[y]=Math.max(bestB[y],score)
    // Count substantial containment in each direction. Ignore overlaps below
    // 8 square metres (32 cells), including slivers at a study window edge.
    if(n>=32){
      if(3*n>=2*b[y])lotsPerParcel[x]++
      if(3*n>=2*a[x])parcelsPerLot[y]++
    }
    const name=observed[x-1].name
    if(name&&(site.axis||site.sides.some(s=>normalize(s.name)===name))){
      checked+=n
      if(normalize(lots[y-1].name)===name)same+=n
    }
  }
  const weighted=(counts,scores)=>counts.reduce((sum,n,i)=>sum+n*scores[i],0)
  const ratio=(n,d)=>d?n/d:0
  const multiple=counts=>{
    const indices=[]
    for(let i=1;i<counts.length;i++)if(counts[i]>=2)indices.push(i-1)
    return indices
  }
  const split=multiple(lotsPerParcel),merged=multiple(parcelsPerLot)
  return {observed,stats:{id:site.id,parcels:observed.length,lots:lots.length,
    splitParcels:split.length,mergedLots:merged.length,flags:{split,merged},
    landM2:actual/4,plannedM2:generated/4,sharedM2:common/4,checkedM2:checked/4,sameM2:same/4,
    coverage:ratio(common,actual),outside:ratio(generated-common,generated),
    overlap:ratio(common,actual+generated-common),
    divisions:ratio(weighted(a,bestA)+weighted(b,bestB),actual+generated),
    alignment:checked?same/checked:null}}
}
