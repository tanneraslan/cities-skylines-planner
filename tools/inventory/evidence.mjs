import { lstat } from 'node:fs/promises'
import { buildingAssets } from './prefabs.mjs'

// Keep only parsed headers in process memory. Refresh file stamps on every
// scan. Never cache playset status, save observations, paths in API responses,
// failed reads, images, archive payloads or cross-snapshot origin mappings.
const headers=new Map()
let weight=0
export async function cachedHeaders(file,id,name) {
  const info=await lstat(file)
  if(!info.isFile()) throw Error('Expected a regular archive')
  const stamp=[id,name,info.dev,info.ino,info.size,info.mtimeMs,info.ctimeMs].join('|')
  const prior=headers.get(file)
  if(prior?.stamp===stamp) return prior.result
  if(prior) { headers.delete(file); weight-=prior.size }
  const result=await buildingAssets(file,id,name,true)
  const size=result.assets.length+(result.identities?.length??0)
  if(!result.limited && size<=50000) {
    while(headers.size>=1024 || weight+size>100000) {
      const first=headers.keys().next().value
      weight-=headers.get(first).size
      headers.delete(first)
    }
    headers.set(file,{stamp,result,size})
    weight+=size
  }
  return result
}

const identity=(type,name)=>JSON.stringify([type,name])
const group=record=>Number.isSafeInteger(record?.originGroup)&&record.originGroup>0?record.originGroup:null
const unknown=status=>({status,supportingNames:0,placedCount:null,lotMatch:'unknown'})

// The same opaque token occurs across multiple prefab types. It is useful for
// corroboration within a snapshot. It cannot establish package identity.
export function evidenceIndex(prefabs,places) {
  if((prefabs?.length??0)>500000 || (places?.length??0)>500000) throw Error('Evidence input exceeds snapshot bounds.')
  const registry=new Map(), observed=new Map(), owners=new Map(), groups=new Map(), byPackage=new Map()
  const known=Array.isArray(prefabs), mapped=Array.isArray(places)
  if(known) for(const r of prefabs) {
    const key=identity(r.type,r.name)
    registry.set(key,registry.has(key)?null:r)
  }
  if(mapped) for(const p of places) {
    if(p.kind!=='building'||p.prefabType!=='BuildingPrefab') continue
    const key=identity(p.prefabType,p.prefab), r=registry.get(key)
    if(!r) continue
    const entry=observed.get(key)??{count:0,lot:null,conflict:false,originMismatch:false}
    if(group(p)!==group(r)) entry.originMismatch=true
    entry.count++
    if(Array.isArray(p.lot)&&p.lot.length===2&&p.lot.every(n=>Number.isInteger(n)&&n>0)) {
      const lot=p.lot.join('x')
      if(entry.lot && entry.lot!==lot) entry.conflict=true
      entry.lot=lot
    }
    observed.set(key,entry)
  }
  function collect(packageId,records) {
    for(const item of records??[]) {
      const key=identity(item.type,item.name)
      if(registry.has(key)) owners.set(key,owners.has(key)?null:packageId)
    }
  }
  function finish() {
    for(const [key,id] of owners) {
      const r=registry.get(key), n=group(r)
      if(!n||!id) continue
      const support=groups.get(n)??{ids:new Set(),names:new Set()}
      support.ids.add(id)
      support.names.add(r.name)
      groups.set(n,support)
      const origins=byPackage.get(id)??new Set()
      origins.add(n)
      byPackage.set(id,origins)
    }
  }
  function assess(packageId,asset) {
    if(!known) return unknown('unavailable')
    const key=identity(asset.type,asset.name), r=registry.get(key)
    if(!registry.has(key)) return unknown('not-referenced')
    if(!r || owners.get(key)!==packageId) return unknown('ambiguous')
    const hits=observed.get(key),support=groups.get(group(r))
    if(hits?.originMismatch || support?.ids.size>1 || byPackage.get(packageId)?.size>1) return unknown('conflicting')
    const supportingNames=Math.max(0,(support?.names.size??0)-1)
    const lotMatch=hits?.conflict?'different':hits?.lot && asset.lotCells?
      hits.lot===asset.lotCells.width+'x'+asset.lotCells.depth?'same':'different':'unknown'
    const status=lotMatch==='different'?'conflicting':supportingNames?'group-supported':'name-only'
    return {status,supportingNames,placedCount:mapped?(hits?.count??0):null,lotMatch}
  }
  return {collect,finish,assess}
}
