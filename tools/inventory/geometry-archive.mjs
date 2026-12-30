// Content IDs only. Each caller supplies local, vetted archive candidates.
// Cache bounded directory data only, never payloads or player permissions.
import {lstat,open} from 'node:fs/promises'
import {archiveReader,archiveStamp,modelDirectory} from './prefabs.mjs'
import {contentLinks} from './geometry.mjs'
import {textureIndex,textureKey,readTile} from './texture.mjs'

function requireFile(stat,stamp){
  if(!stat.isFile()||archiveStamp(stat)!==stamp)throw Error('Model archive changed')
}
async function withFile(file,stamp,offset,fn){
  const f=await open(file,'r')
  try{
    requireFile(await f.stat(),stamp)
    const result=await fn(archiveReader(f,offset))
    requireFile(await f.stat(),stamp)
    return result
  }finally{await f.close()}
}
// Multiple sibling archives can contribute to one building. Keep those
// requests from evicting the large, shared base-game directory indexes.
const gameCache=new Map(),packageCache=new Map()
export async function modelIndex(file,kind='package'){
  const game=kind==='game',cache=game?gameCache:packageCache
  const info=await lstat(file)
  if(!info.isFile())throw Error('Model archive unavailable')
  const stamp=archiveStamp(info)
  const key=JSON.stringify([file,kind,stamp])
  if(cache.has(key))return cache.get(key)
  const job=modelDirectory(file,kind,async a=>{
    if(a.stamp!==stamp)throw Error('Model archive changed')
    const refs=await contentLinks(a.entries,a.contents)
    const colors=await textureIndex(a.entries,a.slice,kind==='game').catch(()=>new Map())
    return {file,stamp,refs,colors,offset:a.offset}
  })
  while(cache.size>=(game?4:12))cache.delete(cache.keys().next().value)
  cache.set(key,job)
  try{
    const result=await job
    if(!result)cache.delete(key)
    return result
  }catch(e){
    cache.delete(key)
    throw e
  }
}
export function linkedTile(index,key,detail){
  const entry=index?.colors.get(key)
  if(!entry)return null
  return withFile(index.file,index.stamp,index.offset,r=>readTile(entry,r.slice,detail))
}
export function linkedMember(index,cid){
  const entry=index?.refs.get(cid)
  if(!entry)return null
  const {name,plain}=entry
  const max=name.endsWith('.Geometry')?8*1024**2:name.endsWith('.Prefab')?2*1024**2:65536
  const load=()=>withFile(index.file,index.stamp,index.offset,r=>r.contents(entry,max))
  const texture=async detail=>linkedTile(index,textureKey(await load()),detail)
  return {name,plain,load,texture}
}
export async function uniqueLink(indices,cid){
  let match
  for(const index of indices)if(index?.refs.has(cid)){
    if(match||!index.refs.get(cid))throw Error('Ambiguous local asset reference')
    match=linkedMember(index,cid)
  }
  return match
}
