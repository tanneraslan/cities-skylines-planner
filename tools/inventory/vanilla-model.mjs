// Render only geometry referenced by a locally resolved base-game prefab.
// Positions and quaternions come from the original prefab, never a lot box.
import {join} from 'node:path'
import {assembleMeshes} from './geometry.mjs'
import {modelIndex,linkedMember,linkedTile} from './geometry-archive.mjs'
import {textureKey} from './texture.mjs'

// Prefer the paired archive. Only consult its sibling for an absent key,
// never for an ambiguous key, an unreadable directory or a corrupt page.
export function vanillaTiles(loadIndex,detail,read=linkedTile){
  const files=['VT.cok','VT_OldTown.cok'],indices=[],tiles=new Map()
  const index=i=>indices[i]??=loadIndex(files[i])
  return async (source,key)=>{
    if((source!==0&&source!==1)||!/^[a-f0-9]{32}$/.test(key))return null
    const primary=await index(source)
    if(!primary?.colors.size)return null
    const archive=primary.colors.has(key)?primary:await index(1-source)
    const entry=archive?.colors.get(key)
    if(!entry)return null
    // Bound actual page reads, including failed decodes. Missing references
    // spend no page budget and repeated parts share the resolved entry.
    if(!tiles.has(entry)&&tiles.size<2)tiles.set(entry,read(archive,key,detail))
    return tiles.get(entry)??null
  }
}

export async function readVanillaModel({folder,archiveName,name,lotCells,meshes,detail}){
  if(archiveName!=='Blob.cok'||!Array.isArray(meshes)||!meshes.length||meshes.length>16)return null
  const {geometry,render,material}=await vanillaSources(folder,detail)
  const records=meshes.map(({position:[x,y,z],rotation:[a,b,c,w],...meta})=>({
    m_RequireState:0,m_Mesh:meta,
    m_Position:{x,y,z},m_Rotation:{value:{x:a,y:b,z:c,w}}
  }))
  const parts=await assembleMeshes(records,render,geometry,material,detail)
  return {building:{name,lotCells},parts}
}
export async function vanillaSources(folder,detail,renderRefs){
  // Some styles share an asset across these two archives. Resolve by exact
  // render ID regardless of the name or theme of the proposed building.
  const packs=['Blob.cok','Blob_OldTown.cok']
  const loaded=await Promise.all(packs.map(n=>modelIndex(join(folder,n),'game').catch(()=>null)))
  let remaining=16*1024**2
  async function geometry({id}){
    if(!/^CID:[a-f\d]{32}$/.test(id))throw Error('Invalid game reference')
    const [first,duplicate]=loaded.filter(pack=>pack?.refs.has(id))
    const member=!duplicate&&linkedMember(first,id)
    if(!member?.name.endsWith('.Geometry')||(remaining-=member.plain)<0)throw Error('No linked game geometry')
    return member.load()
  }
  const render=entry=>{
    const meta=typeof entry==='string'?renderRefs?.get(entry.slice('UnityGUID:'.length)):entry
    if(!meta)throw Error('Missing game render reference')
    return {m_GeometryAsset:{id:meta.geometry},lods:meta.lods?.map((geometry,i)=>({geometry,surfaces:meta.lodSurfaces?.[i]})),
      m_SurfaceAssets:{$rcontent:meta.surfaces?.map(id=>({id}))}}
  }
  const tile=vanillaTiles(file=>modelIndex(join(folder,file),'game'),detail)
  async function material({id:cid}){
    const [index,duplicate]=loaded.filter(pack=>pack?.refs.has(cid))
    if(!index||duplicate)return
    const surface=linkedMember(index,cid)
    if(!surface?.name.endsWith('.Surface'))return
    const key=textureKey(await surface.load())
    if(!key)return
    return tile(index===loaded[0]?0:1,key)
  }
  return {geometry,render,material}
}
