// Read-only, local base game catalog. Unity 2022 serialized files, version 22,
// little endian, without type trees. Resolve script names via MonoScript and
// file-local PPtrs on every new version. No assembly loading, writes, or dump.
import {lstat,open} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {createHash} from 'node:crypto'
import {accessNames} from './prefabs.mjs'

const MB=1024**2
const align=x=>Math.ceil(x/4)*4
function guard(ok){if(!ok)throw Error('Unsupported game asset layout')}
async function read(f,offset,length){
  guard(length>0&&length<=128*MB)
  const result=Buffer.allocUnsafe(length)
  for(let i=0;i<length;){
    const {bytesRead}=await f.read(result,i,length-i,offset+i)
    guard(bytesRead)
    i+=bytesRead
  }
  return result
}

export function objectIndex(header,metadata,size){
  guard(header.readUInt32BE(8)===22&&header[16]===0&&Number(header.readBigUInt64BE(24))===size)
  const data=Number(header.readBigUInt64BE(32))
  guard(data>=48+metadata.length&&data<size)
  const end=metadata.indexOf(0)
  guard(end>0&&end<64&&metadata[end+5]===0)
  let i=end+6
  const n=metadata.readUInt32LE(i),types=[]
  guard(n<=10000)
  i+=4
  for(let j=0;j<n;j++){
    const type=metadata.readInt32LE(i)
    types.push(type)
    i+=23+(type===114?16:0)
  }
  const count=metadata.readUInt32LE(i)
  i=align(i+4)
  guard(count<=500000&&i+count*24<=metadata.length)
  const entries=new Map()
  for(let j=0;j<count;j++,i+=24){
    const type=types[metadata.readUInt32LE(i+20)]
    if(type!==114&&type!==115)continue
    const id=Number(metadata.readBigInt64LE(i))
    const start=data+Number(metadata.readBigUInt64LE(i+8))
    const length=metadata.readUInt32LE(i+16)
    guard(Number.isSafeInteger(id)&&id>0&&start+length<=size&&!entries.has(id))
    entries.set(id,{type,start,length})
  }
  return entries
}

async function objects(file,type){
  const f=await open(file,'r')
  try{
    const stat=await f.stat()
    guard(stat.isFile())
    const header=await read(f,0,48)
    const bytes=header.readUInt32BE(20)
    guard(bytes<=16*MB)
    const index=objectIndex(header,await read(f,48,bytes),stat.size)
    let lo=Infinity,hi=0
    for(const o of index.values())if(o.type===type){
      lo=Math.min(lo,o.start);hi=Math.max(hi,o.start+o.length)
    }
    // Current release groups all relevant components in one 68 MiB range.
    const data=await read(f,lo,hi-lo)
    const after=await f.stat()
    guard(stat.size===after.size&&stat.mtimeMs===after.mtimeMs)
    return {
      ids:index.keys(),
      get(id){
        const o=index.get(id)
        if(o?.type===type)return data.subarray(o.start-lo,o.start-lo+o.length)
      }
    }
  }finally{await f.close()}
}
function stringAt(b,at){
  const n=b.readUInt32LE(at)
  guard(n>0&&n<=512&&at+4+n<=b.length)
  return {value:b.toString('utf8',at+4,at+4+n),end:align(at+4+n)}
}
function scripts(src){
  const recognized=new Map()
  for(const id of src.ids){
    const b=src.get(id)
    if(!b?.includes('Game.Prefabs')&&!b?.includes('UnityObjectsMap'))continue
    const name=stringAt(b,0)
    const type=stringAt(b,name.end+20)
    const ns=stringAt(b,type.end)
    if(name.value===type.value&&((ns.value==='Game.Prefabs'&&stringAt(b,ns.end).value==='Game')||
       (name.value==='UnityObjectsMap'&&ns.value==='Colossal.IO.AssetDatabase')))
      recognized.set(id,type.value)
  }
  guard([...recognized.values()].includes('BuildingPrefab'))
  return recognized
}

const cidTable=Array.from({length:256},(_,i)=>((i&15)*16+(i>>4)).toString(16).padStart(2,'0'))
const cid=(b,i)=>'CID:'+Array.from(b.subarray(i,i+16),v=>cidTable[v]).join('')
function ref(b,offset){
  if(b.readInt32LE(offset)!==0)return null
  return Number(b.readBigInt64LE(offset+4))
}
function refs(b,offset){
  const n=b.readUInt32LE(offset)
  guard(n<=256&&offset+4+n*12<=b.length)
  return Array.from({length:n},(_,i)=>ref(b,offset+4+i*12))
}

export function gameBuildings(src,scriptNames,zoneRefs=new Map(),renderRefs=new Map()){
  const script=b=>b?.length>=32&&b.readInt32LE(16)===1?scriptNames.get(Number(b.readBigInt64LE(20))):null
  function prefab(b){
    const {value:name,end}=stringAt(b,28)
    guard(b.readUInt32LE(end)===1&&name.length<=180&&!/[\x00-\x1f\x7f]/.test(name))
    const components=new Map()
    const members=refs(b,end+12)
    for(const id of members){
      const member=src.get(id)
      const key=script(member)
      if(key)components.set(key,member)
    }
    guard(!components.has('ContentPrerequisite')&&!components.has('CompanyObject'))
    return {name,components,tail:b.subarray(end+16+members.length*12)}
  }
  function render(id,main=true){
    const blob=src.get(id)
    guard(script(blob)==='RenderPrefab')
    const {components,tail}=prefab(blob)
    guard(tail.length>=20)
    const geometry=cid(tail,0)
    const n=tail.readUInt32LE(16)
    guard(n<=64&&20+16*n<=tail.length)
    const surfaces=Array.from({length:n},(_,i)=>cid(tail,20+i*16))
    if(!main)return {geometry,surfaces}
    const lods=[],lodSurfaces=[],lod=components.get('LodProperties')
    if(lod&&lod.length>=64&&lod.readUInt32LE(48)===1){
      for(const ptr of refs(lod,60).slice(0,4)){
        try{
          const child=render(ptr,false)
          lods.push(child.geometry);lodSurfaces.push(child.surfaces)
        }catch{/* Optional LOD. */}
      }
    }
    return {geometry,surfaces,lods,lodSurfaces}
  }
  const list=[],zones=new Map(),approvedMeshes=new Map()
  let guidMap
  for(const pathId of src.ids){
    const b=src.get(pathId)
    if(script(b)==='UnityObjectsMap'&&stringAt(b,28).value==='PrefabsMap')guidMap=b
    if(script(b)!=='BuildingPrefab')continue
    try{
      const {name,tail,components}=prefab(b)
      const spawn=components.get('SpawnableBuilding')
      if(spawn?.length!==76||spawn.readUInt32LE(52)!==1)continue
      const zone=ref(spawn,56)
      if(!zones.has(zone)){
        const z=src.get(zone)
        guard(script(z)==='ZonePrefab')
        const p=prefab(z)
        guard(p.components.has('UIObject'))
        zones.set(zone,p.name)
      }
      const zoneName=zones.get(zone)
      const n=tail.readUInt32LE(0)
      guard(n>0&&n<=16&&tail.length===20+n*48)
      const access=accessNames[tail.readUInt32LE(tail.length-12)]
      const width=tail.readUInt32LE(tail.length-8),depth=tail.readUInt32LE(tail.length-4)
      const dimensions=/_(\d+)x(\d+)$/.exec(name)
      guard(access&&width>=1&&width<=64&&depth>=1&&depth<=64&&
        Number(dimensions?.[1])===width&&Number(dimensions[2])===depth)
      const meshes=[],links=[]
      for(let i=0;i<n;i++){
        const k=4+i*48
        const tr=Array.from({length:7},(_,j)=>tail.readFloatLE(k+12+j*4))
        guard(tr.every(v=>Number.isFinite(v)&&Math.abs(v)<2000)&&Math.abs(Math.hypot(...tr.slice(3))-1)<.01)
        const meshId=ref(tail,k)
        const model=approvedMeshes.get(meshId)??render(meshId)
        links.push([meshId,model])
        meshes.push({...model,position:tr.slice(0,3),rotation:tr.slice(3)})
      }
      const id='cs2:game:'+createHash('sha256').update('BuildingPrefab/'+name).digest('hex').slice(0,24)
      list.push({id,name,zoneName,lotCells:{width,depth},access,role:'spawnable',
        type:'BuildingPrefab',encoding:'unity',placementVerified:false,meshes})
      for(const [meshId,model] of links)approvedMeshes.set(meshId,model)
    }catch{/* Skip content-gated, ambiguous and unsupported records. */}
  }
  guard(new Set(list.map(a=>a.id)).size===list.length)
  // Custom spawnables may point to a vanilla zone via UnityGUID, unlike
  // the CID reference for another mod's custom zone.
  if(guidMap){
    const start=stringAt(guidMap,28).end
    const count=guidMap.readUInt32LE(start)
    const at=start+4+count*36
    if(count<=100000&&at+4+12*count===guidMap.length&&guidMap.readUInt32LE(at)===count){
      for(let i=0;i<count;i++){
        const ptr=ref(guidMap,at+4+i*12)
        const zone=zones.get(ptr)
        let model=approvedMeshes.get(ptr)
        // A modded building may reuse a base-game mesh that none of the
        // vanilla spawnables use. Apply the same validation to that mesh.
        if(!zone&&!model){
          if(script(src.get(ptr))!=='RenderPrefab')continue
          try{model=render(ptr)}catch{continue}
        }
        const k=start+4+36*i,code=guidMap.toString('ascii',k+4,k+36)
        if(guidMap.readUInt32LE(k)===32&&/^[0-9a-f]{32}$/.test(code)){
          if(zone)zoneRefs.set(code,zone)
          else renderRefs.set(code,model)
        }
      }
    }
  }
  return list
}

export const defaultRoots=()=>{
  if(process.env.PLANNER_CS2_GAME)return [resolve(process.env.PLANNER_CS2_GAME)]
  if(process.platform!=='win32')return []
  const libraries=[join(process.env['ProgramFiles(x86)']||'C:/Program Files (x86)','Steam'),
    ...['C','D','E','F','G','H'].map(d=>d+':/SteamLibrary')]
  return libraries.map(base=>join(base,'steamapps','common','Cities Skylines II'))
}
let cache
async function location(){
  for(const root of defaultRoots()){
    const data=join(root,'Cities2_Data'),folder=join(data,'Content','Game')
    const global=join(data,'globalgamemanagers.assets'),resources=join(data,'resources.assets')
    try{
      const stat=await lstat(resources)
      if(!stat.isFile()||!(await lstat(data)).isDirectory())continue
      const manager=await lstat(global)
      if(!manager.isFile()||!(await lstat(folder)).isDirectory())continue
      const stamp=[folder,...[stat,manager].flatMap(s=>[s.size,s.ino,s.mtimeMs,s.ctimeMs])].join('|')
      const version=String(Math.floor(Math.max(stat.mtimeMs,manager.mtimeMs)))
      return {stamp,global,resources,version,folder}
    }catch{/* No installation here. */}
  }
}

export async function vanillaIndex(){
  const loc=await location()
  if(!loc)return null
  if(loc.stamp===cache?.stamp)return cache.job
  const job=(async()=>{
    const scriptNames=scripts(await objects(loc.global,115))
    const zoneRefs=new Map(),renderRefs=new Map()
    const assets=gameBuildings(await objects(loc.resources,114),scriptNames,zoneRefs,renderRefs)
    guard(assets.length>0&&(await location())?.stamp===loc.stamp)
    return {folder:loc.folder,version:loc.version,assets,zoneRefs,renderRefs}
  })()
  cache={stamp:loc.stamp,job}
  return job
}

export async function vanillaPackage(prefabs,custom=[]){
  const pack=await vanillaIndex()
  if(!pack)return null
  const known=new Set((prefabs??[]).filter(o=>o.type==='BuildingPrefab').map(o=>o.name))
  for(const pkg of custom)for(const a of pkg.assets??[]){
    if(a.zoneGuid&&pack.zoneRefs.has(a.zoneGuid))a.zoneName=pack.zoneRefs.get(a.zoneGuid)
  }
  return {id:'cs2:game',name:'Vanilla',version:pack.version,status:'enabled',installed:true,enabled:true,
    issues:[],dlc:[],tags:['Vanilla'],requires:[],readyForReview:true,assetScan:'headers',
    assets:pack.assets.map(({meshes,...a})=>({...a,referencedBySave:prefabs?known.has(a.name):null}))}
}

export async function vanillaModel({version,assetId,detail}){
  if(!/^cs2:game:[a-f0-9]{24}$/.test(assetId))return null
  const pack=await vanillaIndex()
  if(!pack||pack.version!==version)return null
  const a=pack.assets.find(a=>a.id===assetId)
  if(!a)return null
  const {readVanillaModel}=await import('./vanilla-model.mjs')
  return readVanillaModel({folder:pack.folder,archiveName:'Blob.cok',id:'cs2:game',assetId,detail,
    name:a.name,lotCells:a.lotCells,meshes:a.meshes})
}
