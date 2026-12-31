// Same lot-space geometry and lighting for the WebGL and agent previews.
// X runs along the lot, Y up, +Z toward the proposed street. Never stretch to fit.
const triple=n=>Number.isSafeInteger(n)&&n>0&&n%3===0
const validLot=lot=>[lot?.width,lot?.depth].every(n=>Number.isSafeInteger(n)&&n>0)
const maxHeader=1024*1024,maxBytes=64*1024*1024

// A prefab ID can survive an update that changes its mesh or lot dimensions.
export function modelKey(ref){
  return JSON.stringify([ref.packageId,ref.version,ref.assetId,ref.assetName,
    ref.lotCells?.width,ref.lotCells?.depth])
}

// Cut a triangle at ground level instead of flattening a buried vertex
// onto the street. A triangle can become a quad, with the same material
// sampled at the intersection. Callers reuse one buffer per mesh part.
function gradeCut(part,a,b,c,out){
  const {positions:p,uv}=part
  let n=0
  for(let k=0,prev=c;k<3;k++){
    const i=k===0?a:k===1?b:c
    const y=p[i+1],h=p[prev+1]
    if(y<0&&h>0||y>0&&h<0){
      const t=h/(h-y)
      out.positions[3*n]=p[prev]+t*(p[i]-p[prev])
      out.positions[3*n+1]=0
      out.positions[3*n+2]=p[prev+2]+t*(p[i+2]-p[prev+2])
      if(out.uv){
        const u=prev/3*2,v=i/3*2
        out.uv[2*n]=uv[u]+t*(uv[v]-uv[u])
        out.uv[2*n+1]=uv[u+1]+t*(uv[v+1]-uv[u+1])
      }
      n++
    }
    if(y>=0){
      out.positions[3*n]=p[i]
      out.positions[3*n+1]=y
      out.positions[3*n+2]=p[i+2]
      if(out.uv){
        out.uv[2*n]=uv[i/3*2]
        out.uv[2*n+1]=uv[i/3*2+1]
      }
      n++
    }
    prev=i
  }
  return n
}

export function modelInfo({building,parts}){
  if(!validLot(building.lotCells))throw Error('Invalid lot size')
  const {width,depth}=building.lotCells
  let x0=Infinity,x1=-Infinity,z0=Infinity,z1=-Infinity,height=0,triangles=0
  const cut={positions:new Float32Array(12)}
  for(const part of parts){
    const {indices,positions:p,tile,uv}=part
    if(!triple(indices.length)||!triple(p.length))throw Error('Incomplete triangles')
    if(tile&&(!(uv instanceof Float32Array)||uv.length!==p.length/3*2||!uv.every(Number.isFinite)))
      throw Error('Invalid texture coordinates')
    triangles+=indices.length/3
    for(let j=0;j<indices.length;j+=3){
      const a=3*indices[j],b=3*indices[j+1],c=3*indices[j+2]
      for(let k=0;k<3;k++){
        const i=3*indices[j+k]
        if(!Number.isFinite(p[i])||!Number.isFinite(p[i+1])||!Number.isFinite(p[i+2]))
          throw Error('Invalid building vertex')
      }
      const clipped=Math.min(p[a+1],p[b+1],p[c+1])<0
      const n=clipped?gradeCut(part,a,b,c,cut):3
      if(n<3)continue
      // Keep the source work budget, plus any additional rendered faces.
      if(n===4)triangles++
      const points=clipped?cut.positions:p
      for(let k=0;k<n;k++){
        const i=3*(clipped?k:indices[j+k])
        x0=Math.min(x0,points[i]);x1=Math.max(x1,points[i]);height=Math.max(height,points[i+1])
        z0=Math.min(z0,points[i+2]);z1=Math.max(z1,points[i+2])
      }
    }
  }
  if(height<.1||x1<=x0||z1<=z0)throw Error('No building volume')
  const round=v=>Math.round(v*10)/10
  return {triangles,heightM:round(height),widthM:round(x1-x0),depthM:round(z1-z0),
    frontGapM:round(depth*4-z1),rearGapM:round(depth*4+z0),
    overhangM:round(Math.max(0,-width*4-x0,x1-width*4,-depth*4-z0,z1-depth*4))}
}

// A small private wire format. Only geometry needed to inspect the shape
// and a checked identity cross the loopback connection.
export function packModel({building,parts},ref){
  if(parts.some(p=>!(p.positions instanceof Float32Array)||!(p.indices instanceof Uint32Array)))
    throw Error('Invalid model buffers')
  modelInfo({building,parts})
  const tiles=[...new Set(parts.map(p=>p.tile).filter(Boolean))]
  const tileSize=tiles[0]?.byteLength===128*128*4?128:512
  if(tiles.length>32||tiles.some(t=>!(t instanceof Uint8Array)||t.byteLength!==tileSize*tileSize*4))
    throw Error('Mixed or invalid model texture sizes')
  const {width,depth}=building.lotCells
  const meta=new TextEncoder().encode(JSON.stringify({name:building.name,lotCells:{width,depth},
    assetId:ref?.assetId,packageId:ref?.packageId,version:ref?.version,
    sizes:parts.map(p=>[p.positions.length,p.indices.length,tiles.indexOf(p.tile)]),tiles:tiles.length,tileSize}))
  let offset=4+Math.ceil(meta.length/4)*4
  const arrays=[...tiles,...parts.flatMap(p=>p.tile?[p.positions,p.indices,p.uv]:[p.positions,p.indices])]
  const size=offset+arrays.reduce((n,a)=>n+a.byteLength,0)
  if(meta.length>maxHeader||size>maxBytes)throw Error('Model exceeds the preview limit')
  const out=new Uint8Array(size)
  new DataView(out.buffer).setUint32(0,meta.length,true)
  out.set(meta,4)
  for(const a of arrays){
    out.set(new Uint8Array(a.buffer,a.byteOffset,a.byteLength),offset)
    offset+=a.byteLength
  }
  return out
}
export function unpackModel(data,ref){
  // A corrupt or stale response leaves the lot available for a schematic preview.
  if(!(data instanceof ArrayBuffer)||data.byteLength<4||data.byteLength>maxBytes)return null
  try{return decode(data,ref)}catch{return null}
}
function decode(data,ref){
  const n=new DataView(data).getUint32(0,true)
  if(!n||n>maxHeader||n>data.byteLength-4)return null
  const header=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(new Uint8Array(data,4,n)))
  const {name,lotCells,sizes,tiles=0,tileSize=512}=header
  // Older local companions only sent the name and lot dimensions.
  for(const key of ['assetId','packageId','version']){
    if(header[key]!==undefined&&String(header[key])!==String(ref[key]))return null
  }
  if(typeof name!=='string'||!name||!validLot(lotCells)||!Array.isArray(sizes)||!sizes.length)return null
  if(![128,512].includes(tileSize)||!Number.isInteger(tiles)||tiles<0||tiles>32)return null
  if(name!==ref.assetName||lotCells.width!==ref.lotCells.width||lotCells.depth!==ref.lotCells.depth)return null
  let offset=4+Math.ceil(n/4)*4
  let bytes=offset+tiles*tileSize*tileSize*4
  for(const size of sizes){
    if(!Array.isArray(size)||size.length!==3)return null
    const [a,b,id]=size
    if(!triple(a)||!triple(b)||!Number.isInteger(id)||id< -1||id>=tiles)return null
    bytes+=4*(a+b+(id<0?0:2*a/3))
  }
  if(bytes!==data.byteLength)return null
  const pages=Array.from({length:tiles},()=>{
    const page=new Uint8Array(data,offset,tileSize*tileSize*4)
    offset+=page.length
    return page
  })
  const parts=sizes.map(([a,b,id])=>{
    const positions=new Float32Array(data,offset,a),indices=new Uint32Array(data,offset+4*a,b)
    offset+=4*(a+b)
    if(pages[id]){
      const uv=new Float32Array(data,offset,2*a/3)
      offset+=uv.byteLength
      return {positions,indices,tile:pages[id],uv}
    }
    return {positions,indices}
  })
  const model={building:{name,lotCells},parts}
  return {...model,info:modelInfo(model)}
}

const clay=[[.89,.58,.43],[.97,.84,.65],[.80,.49,.39],[.72,.75,.72]]
const finishes=[[.33,.52,.59],[.42,.49,.55]]
export function modelFaces(model,visit){
  // Study colors belong to the prefab. A change in draw order, inspection
  // or the number of visible neighbors should not repaint an entire block.
  let index=0
  for(const ch of model.building?.name??'')index=(Math.imul(index,31)+ch.codePointAt(0))>>>0
  for(const [k,part] of model.parts.entries()){
    const {indices,positions:p}=part
    let cut
    const base=k?finishes[Math.min(1,k-1)]:clay[index%clay.length]
    for(let j=0;j<indices.length;j+=3){
      const a=indices[j]*3,b=indices[j+1]*3,c=indices[j+2]*3
      const ux=p[b]-p[a],uy=p[b+1]-p[a+1],uz=p[b+2]-p[a+2]
      const vx=p[c]-p[a],vy=p[c+1]-p[a+1],vz=p[c+2]-p[a+2]
      const x=uy*vz-uz*vy,y=uz*vx-ux*vz,z=ux*vy-uy*vx
      const len=Math.sqrt(x*x+y*y+z*z)
      if(len<1e-8||Math.max(p[a+1],p[b+1],p[c+1])<0)continue
      const light=.46+.54*Math.max(0,(.48*x+.72*y+.5*z)/len)
      const tone=k===0&&Math.abs(y)>.8*len?(p[a+1]>model.info.heightM-.45?[1,.96,.85]:[.48,.55,.58]):base
      const lit=.58+.51*Math.max(0,(.48*x+.72*y+.5*z)/len)
      const color=[tone[0]*light,tone[1]*light,tone[2]*light]
      if(Math.min(p[a+1],p[b+1],p[c+1])>=0){
        visit(p,a,b,c,color,part,lit)
      }else{
        cut??={positions:new Float32Array(12),uv:part.tile?new Float32Array(8):null,tile:part.tile}
        const n=gradeCut(part,a,b,c,cut)
        if(n>=3)visit(cut.positions,0,3,6,color,cut,lit)
        if(n===4)visit(cut.positions,0,6,9,color,cut,lit)
      }
    }
  }
}
export function lotTransform(lot,ground){
  const [a,b]=lot.outline,dx=(b[0]-a[0])/lot.spanM,dy=(b[1]-a[1])/lot.spanM
  return (p,i)=>[lot.center[0]+dx*p[i]+dy*p[i+2],lot.center[1]+dy*p[i]-dx*p[i+2],ground+Math.max(0,p[i+1])]
}

// Union of projected above-ground triangles clipped to the parcel. Sampling
// scanlines retains holes and setbacks. This is not a foundation or collider.
export function roofMask(model){
  const {width,depth}=model.building.lotCells
  const n=160,mask=new Uint8Array(n*n)
  const sx=n/(8*width),sy=n/(8*depth)
  // Clipping a triangle against a horizontal plane leaves at most a quad.
  const xs=new Float64Array(4),ys=new Float64Array(4),cut=.1
  let budget=2000000
  for(const {positions:p,indices} of model.parts){
    for(let j=0;j<indices.length;j+=3){
      const a=3*indices[j],b=3*indices[j+1],c=3*indices[j+2]
      if(Math.max(p[a+1],p[b+1],p[c+1])<cut)continue
      // A vertical wall covers no pixels from above. Avoid scanning its
      // entire height in the image for every repeated panel of a tower.
      if((p[b]-p[a])*(p[c+2]-p[a+2])===(p[c]-p[a])*(p[b+2]-p[a+2]))continue
      let count=0
      for(let k=0,prev=c;k<3;k++){
        const i=3*indices[j+k],above=p[i+1]>=cut
        if(above!==(p[prev+1]>=cut)){
          const t=(cut-p[prev+1])/(p[i+1]-p[prev+1])
          xs[count]=n/2+sx*(p[prev]+t*(p[i]-p[prev]))
          ys[count++]=n/2-sy*(p[prev+2]+t*(p[i+2]-p[prev+2]))
        }
        if(above){
          xs[count]=n/2+sx*p[i]
          ys[count++]=n/2-sy*p[i+2]
        }
        prev=i
      }
      const lo=Math.max(0,Math.ceil(Math.min(ys[0],ys[1],ys[2],ys[count-1])-.5))
      const hi=Math.min(n,Math.ceil(Math.max(ys[0],ys[1],ys[2],ys[count-1])-.5))
      for(let y=lo;y<hi;y++){
        if(--budget<0)return null
        const v=y+.5
        let left=Infinity,right=-Infinity
        for(let k=0,i=count-1;k<count;i=k++){
          if((v<ys[i])===(v<ys[k]))continue
          const t=xs[i]+(xs[k]-xs[i])*(v-ys[i])/(ys[k]-ys[i])
          left=Math.min(left,t);right=Math.max(right,t)
        }
        const start=Math.max(0,Math.ceil(left-.5)),end=Math.min(n,Math.ceil(right-.5))
        if(end>start)mask.fill(1,y*n+start,y*n+end)
      }
    }
  }
  return {mask,n,percent:Math.round(100*mask.reduce((a,v)=>a+v,0)/(n*n))}
}
