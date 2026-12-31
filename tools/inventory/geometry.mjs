// Local .Geometry v1 streams. No package code, shaders or arbitrary paths.
// Optional base color comes from linked, bounded texture pages only.
import {zstdDecompressSync} from 'node:zlib'
import {MeshoptDecoder} from 'meshoptimizer/decoder'
import {binaryPrefab} from './geometry-binary.mjs'

function check(ok){
  if(!ok)throw Error('Unsupported building model')
}
function contentId(id){
  check(typeof id==='string'&&/^CID:[a-f\d]{32}$/i.test(id))
  return 'CID:'+id.slice(4).toLowerCase()
}
export async function decodeGeometry(raw,budget={vertices:120000,indices:300000}){
  await MeshoptDecoder.ready
  const count=raw.readUInt32LE(2)
  check(raw.readUInt16LE(0)===1&&count>0&&count<=32)
  const codec=raw.readUInt32LE(6)
  check(codec===2||codec===3)
  let cursor=10+128*count
  // Streams are grouped by attribute across all submeshes, indices first.
  const streams=Array.from({length:count},()=>[])
  for(const k of [14,0,1,2,3,4,5,6,7,8,9,10,11,12,13]){
    for(let i=0;i<count;i++){
      const len=raw.readUInt32LE(22+88*i+4*k)
      streams[i][k]=raw.subarray(cursor,cursor+len)
      cursor+=len
    }
  }
  check(cursor===raw.length)
  const parts=[]
  for(let i=0;i<count;i++){
    const at=6+88*i,desc=10+88*count+40*i
    const n=raw.readUInt32LE(at+80),m=raw.readUInt32LE(at+84)
    check(n>0&&m>0&&m%3===0&&n<=budget.vertices&&m<=budget.indices)
    budget.vertices-=n;budget.indices-=m
    // Older geometry leaves the redundant vertex count at zero. The stream
    // header, bounded decode and every decoded index still validate the size.
    const redundant=raw.readUInt32LE(desc+12)
    check(raw.readUInt32LE(desc+4)===m&&(!redundant||redundant===n))
    const stream=k=>streams[i][k]
    const indices=new Uint32Array(m),positions=new Float32Array(3*n)
    const unpack=v=>zstdDecompressSync(v,{maxOutputLength:4*1024*1024})
    const idx=unpack(stream(14)),xyz=unpack(stream(0))
    if(codec===2){
      // Some creators write Zstandard-compressed raw streams. The tag at
      // offset six covers every submesh in this geometry container.
      check((idx.length===m*2||idx.length===m*4)&&xyz.length===n*12)
      for(let j=0;j<m;j++)indices[j]=idx.length===2*m?idx.readUInt16LE(2*j):idx.readUInt32LE(4*j)
      new Uint8Array(positions.buffer).set(xyz)
    }else{
      MeshoptDecoder.decodeIndexBuffer(new Uint8Array(indices.buffer),m,4,idx)
      MeshoptDecoder.decodeVertexBuffer(new Uint8Array(positions.buffer),n,12,xyz)
    }
    check(indices.every(j=>j<n)&&positions.every(v=>Number.isFinite(v)&&Math.abs(v)<4096))
    let uv
    if(stream(4).length)try{
      const data=unpack(stream(4))
      let bytes=data
      if(codec===3){
        // Meshopt needs the decoded stride up front. Retry float pairs only
        // if the stream itself rejects the usual half-precision layout.
        const decode=stride=>{
          const out=new Uint8Array(n*stride)
          MeshoptDecoder.decodeVertexBuffer(out,n,stride,data)
          return out
        }
        try{bytes=decode(4)}catch{bytes=decode(8)}
      }
      check(bytes.length===n*4||bytes.length===n*8)
      const floats=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
      const values=bytes.length===n*4?Float32Array.from({length:n*2},(_,j)=>floats.getFloat16(j*2,true)):
        Float32Array.from({length:n*2},(_,j)=>floats.getFloat32(j*4,true))
      if(values.every(v=>Math.abs(v)<1024))uv=values
    }catch{} // Other UV encodings can still display as colored geometry.
    parts.push({indices,positions,uv})
  }
  return parts
}

// Some component serializers use unnamed scalars inside objects. Skip that
// subtree while respecting quoted braces. Only root fields supply mesh links.
function parse(raw){
  if(raw[0]===2)return binaryPrefab(raw)
  const s=raw.toString('utf8')
  const start=/"components"\s*:\s*\{/.exec(s)
  let text=s
  if(start){
    let i=start.index+start[0].length,depth=1,quoted=false
    for(;depth&&i<s.length;i++){
      if(quoted&&s[i]==='\\')i++
      else if(s[i]==='"')quoted=!quoted
      else if(!quoted)depth+=Number(s[i]==='{')-Number(s[i]==='}')
    }
    check(!depth)
    text=s.slice(0,start.index)+'"components":null'+s.slice(i)
  }
  const root=JSON.parse(text.replace(/([:,\[]\s*)\$fstrref:(?=")/g,'$1'))
  const lods=/"m_LodMeshes"\s*:\s*\{[^{}]{0,220}?"\$rcontent"\s*:\s*\[([^\]]{0,360})\]/.exec(s)
  root.lods=lods?[...lods[1].matchAll(/"(CID:[a-f0-9]{32})"/gi)].map(m=>contentId(m[1])).slice(0,4):[]
  return root
}
// A block usually contains many members from the same pack. Validate link
// identities once per unchanged archive, with bounded concurrency and memory.
// No open handles, meshes, image bytes or failed indexes are retained.
const linkCache=new Map()
async function linkIds(links,load){
  const ids=new Array(links.length)
  let index=0
  async function next(){
    while(index<links.length){
      const i=index++
      ids[i]='CID:'+(await load(links[i],128)).toString().toLowerCase()
    }
  }
  await Promise.all(Array.from({length:Math.min(8,links.length)},next))
  return ids
}
export async function contentLinks(entries,load,stamp){
  const members=new Map(),refs=new Map()
  for(const entry of entries){
    check(!members.has(entry.name))
    members.set(entry.name,entry)
  }
  const links=entries.filter(e=>/\.(Prefab|Geometry|Surface)\.cid$/i.test(e.name)&&e.plain===32)
  check(links.length<=18000)
  let task=stamp&&linkCache.get(stamp)
  if(!task){
    task=linkIds(links,load)
    if(stamp){
      while(linkCache.size>=12)linkCache.delete(linkCache.keys().next().value)
      linkCache.set(stamp,task)
      task.catch(()=>linkCache.delete(stamp))
    }
  }
  const ids=await task
  check(ids.length===links.length)
  for(const [i,link] of links.entries()){
    const id=ids[i]
    refs.set(id,refs.has(id)?null:members.get(link.name.slice(0,-4)))
  }
  return refs
}
export async function readModel(raw,entries,load,slice,stamp,options){
  const root=parse(raw),meshes=root.m_Meshes?.$rcontent
  check(root.active===true&&/^(?:\d+\|)?Game\.Prefabs\.BuildingPrefab, Game$/.test(root.$type))
  check(Array.isArray(meshes)&&meshes.length>0&&meshes.length<=32)
  check(meshes.every(m=>m.m_RequireState!==0||typeof m.m_Mesh==='string'))
  const refs=await contentLinks(entries,load,stamp)
  let base
  if(meshes.some(m=>m.m_RequireState===0&&/^UnityGUID:[a-f0-9]{32}$/.test(m.m_Mesh))){
    const {vanillaIndex}=await import('./vanilla.mjs')
    const {vanillaSources}=await import('./vanilla-model.mjs')
    const pack=await vanillaIndex()
    check(pack)
    base=await vanillaSources(pack.folder,options?.detail,pack.renderRefs)
  }
  let texture
  if(slice&&options?.detail!=='thumbnail')try{
    const {textureReader}=await import('./texture.mjs')
    texture=await textureReader(entries,slice,stamp,options?.detail)
  }catch{}
  let bytes=16*1024**2
  async function resolve(id,type){
    id=contentId(id)
    const member=refs.has(id)?refs.get(id):await options?.linked?.(id)
    check(member&&member.name.endsWith(type))
    bytes-=member.plain
    check(bytes>=0)
    return member.load?member.load():load(member,type==='.Prefab'?2*1024**2:8*1024**2)
  }
  async function readRender(id){
    if(base&&(typeof id==='object'||/^UnityGUID:[a-f0-9]{32}$/.test(id)))return base.render(id)
    const render=parse(await resolve(id,'.Prefab'))
    check(render.active===true&&/^(?:\d+\|)?Game\.Prefabs\.RenderPrefab, Game$/.test(render.$type)&&!render.m_IsImpostor)
    check(typeof render.m_GeometryAsset==='string')
    // Object-valued references are reserved for trusted base-game metadata.
    if(!Array.isArray(render.m_SurfaceAssets?.$rcontent)||render.m_SurfaceAssets.$rcontent.some(id=>typeof id!=='string'))
      delete render.m_SurfaceAssets
    return render
  }
  const external=new Map()
  async function material(id){
    if(base&&typeof id==='object')return base.material(id)
    id=contentId(id)
    const surface=refs.get(id)
    if(texture&&surface?.name.endsWith('.Surface')&&surface.plain<=65536)
      return texture(await load(surface,65536))
    // Reusing a page for another mesh costs no additional read.
    if(external.has(id))return external.get(id)
    if(!refs.has(id)&&options?.linked&&external.size<2){
      const linked=await options.linked(id)
      if(!linked?.name.endsWith('.Surface'))return
      external.set(id,linked.texture(options.detail))
      return external.get(id)
    }
  }
  return assembleMeshes(meshes,readRender,id=>base&&typeof id==='object'?base.geometry(id):resolve(id,'.Geometry'),material,options?.detail)
}

// Only explicitly linked LODs may replace an expensive main mesh. Failed
// decodes spend the byte budget but cannot invalidate the next vertex budget.
export async function assembleMeshes(meshes,readRender,readGeometry,material,detail){
  check(meshes.length>0&&meshes.length<=32)
  const budget={vertices:240000,indices:480000}
  // A wing can be repeated with different transforms and surface assignments.
  // Cache only this building's successful reads. Object references resolve
  // against the game, while strings resolve against the package and its links.
  const renders=new Map(),local=new Map(),game=new Map()
  async function prefab(ref){
    if(!renders.has(ref))renders.set(ref,await readRender(ref))
    return renders.get(ref)
  }
  async function shape(ref){
    const cache=typeof ref==='string'?local:game
    const key=cache===game&&typeof ref?.id==='string'?ref.id:ref
    const previous=cache.get(key)
    if(previous){
      // Reuse saves archive bytes and decoding, not the rendered vertex cost.
      check(previous.vertices<=budget.vertices&&previous.indices<=budget.indices)
      budget.vertices-=previous.vertices
      budget.indices-=previous.indices
      return previous.parts
    }
    const remaining={...budget}
    const parts=await decodeGeometry(await readGeometry(ref),remaining)
    cache.set(key,{parts,vertices:budget.vertices-remaining.vertices,indices:budget.indices-remaining.indices})
    Object.assign(budget,remaining)
    return parts
  }
  const parts=[]
  for(const mesh of meshes){
    if(mesh.m_RequireState!==0)continue
    const main=await prefab(mesh.m_Mesh)
    const levels=main.lods?.slice(0,3)??[]
    const order=detail==='area'||detail==='thumbnail'?[...levels.slice(0,1),null,...levels.slice(1)]:[null,...levels]
    let decoded,render,error
    for(const level of order)try{
      render=level==null?main:await prefab(level)
      decoded=await shape(render.m_GeometryAsset)
      break
    }catch(e){error=e}
    if(!decoded)throw error
    const {x,y,z,w}=mesh.m_Rotation.value,p=mesh.m_Position
    check([x,y,z,w,p.x,p.y,p.z].every(Number.isFinite)&&Math.abs(Math.hypot(x,y,z,w)-1)<.001)
    for(const [index,{indices,positions,uv}] of decoded.entries()){
      const v=new Float32Array(positions.length)
      for(let i=0;i<v.length;i+=3){
        const a=positions[i],b=positions[i+1],c=positions[i+2]
        const u=2*(y*c-z*b),t=2*(z*a-x*c),s=2*(x*b-y*a)
        v[i]=p.x+a+w*u+y*s-z*t
        v[i+1]=p.y+b+w*t+z*u-x*s
        v[i+2]=p.z+c+w*s+x*t-y*u
      }
      check(v.every(k=>Math.abs(k)<4096))
      const part={positions:v,indices}
      const surface=render.m_SurfaceAssets?.$rcontent?.[index]
      if(detail!=='thumbnail'&&material&&uv&&surface)try{
        const tile=await material(surface)
        if(tile)Object.assign(part,{uv,tile})
      }catch{}
      parts.push(part)
    }
  }
  check(parts.length>0)
  return parts
}
