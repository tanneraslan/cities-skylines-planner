import { z } from 'zod'
import { scanInventory } from '../tools/inventory/index.mjs'
import { file, readManifest } from './base.mjs'
import { readReviews } from './reviews.mjs'

const dimension=z.number().int().min(1).max(1023).optional()
export const buildingSearchSchema=z.strictObject({
  query:z.string().trim().max(100).default(''),
  width:dimension,depth:dimension,fit:z.enum(['exact','within']).default('exact'),
  rotate:z.boolean().default(true),
  evidence:z.enum(['any','reviewed','referenced','placed','group-supported']).default('any'),
  offset:z.number().int().nonnegative().default(0),
  limit:z.number().int().min(1).max(40).default(20)
})
const normalize=s=>s.normalize('NFKD').replace(/\p{M}+/gu,'').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim()
const compact=s=>normalize(s).replaceAll(' ','')
const compare=(a,b)=>a<b?-1:a>b?1:0

function parameters(options) {
  const p=buildingSearchSchema.parse(options)
  if(p.query && compact(p.query).length<3) throw Error('Use at least three letters or digits for a building search.')
  if(!p.query && !p.width && !p.depth && p.evidence==='any')
    throw Error('Choose a building term, lot dimension or evidence filter.')
  return p
}

// Work outwards from packages whose declared requirements have all cleared.
// An unresolved dependency, blocked DLC or dependency cycle cannot seed this set.
function eligiblePackages(packages,warnings) {
  const pending=new Map(),dependents=new Map(),queue=[]
  for(const p of packages) {
    if(p.status!=='enabled') {
      if(p.enabled===true) warnings.add('enabled-package-unresolved')
      continue
    }
    if(!p.installed || !p.enabled || !p.version || !p.readyForReview || p.issues?.length ||
      p.dlc?.length || p.assetScan==='partial') {
      warnings.add('unconfirmed-packages-excluded')
      continue
    }
    const deps=new Set(p.requires)
    pending.set(p.id,deps.size)
    if(!deps.size) queue.push(p.id)
    for(const id of deps) {
      if(!dependents.has(id)) dependents.set(id,[])
      dependents.get(id).push(p.id)
    }
  }
  for(let i=0;i<queue.length;i++) for(const id of dependents.get(queue[i])??[]) {
    const count=pending.get(id)-1
    pending.set(id,count)
    if(!count) queue.push(id)
  }
  if(queue.length!==pending.size) warnings.add('dependency-chain-unconfirmed')
  return new Set(queue)
}

function reviewIndex(reviews) {
  const index=new Map()
  for(const r of reviews) {
    if(!r.assetId || !['asset-preview','in-game'].includes(r.scope)) continue
    const key=JSON.stringify([r.packageId,r.version,r.assetId]), prior=index.get(key)
    if(!prior || Date.parse(r.reviewedAt)>=Date.parse(prior.reviewedAt)) index.set(key,r)
  }
  return index
}

function dimensions(lot,p) {
  if(!p.width && !p.depth) return false
  if(!lot) return null
  const pass=(n,requested)=>requested==null || (p.fit==='exact'?n===requested:n<=requested)
  if(pass(lot.width,p.width) && pass(lot.depth,p.depth)) return false
  return p.rotate && pass(lot.depth,p.width) && pass(lot.width,p.depth) ? true : null
}

function evidenceMatches(filter,a,review,collision) {
  const ev=a.saveEvidence
  switch(filter) {
    case 'reviewed': return !!review
    case 'referenced': return a.referencedBySave===true
    case 'placed': return !collision && ev?.placedCount>0 && ['group-supported','name-only'].includes(ev.status)
    case 'group-supported': return !collision && ev?.status==='group-supported'
    default: return true
  }
}

function matchTerms(name,review,terms,query) {
  const full=compact(name)
  const fields=new Set(),phrases=[]
  if(review) for(const key of ['correction','visible','uses','style','era','access']) {
    for(const text of [review[key]].flat()) if(text) phrases.push({key,text,normalized:compact(text)})
  }
  let excerpt=null
  for(const term of terms) {
    if(full.includes(term)) {fields.add('name');continue}
    const phrase=phrases.find(p=>p.normalized.includes(term))
    if(!phrase) return null
    fields.add(phrase.key)
    excerpt??=phrase.text
  }
  const rank=!terms.length || full===query ? 0 : fields.size===1&&fields.has('name') ? 1 : fields.has('name') ? 2 : 3
  return {rank,fields:[...fields],excerpt}
}

// Pure query over an already scanned catalog. Only the returned page is
// serialized. Never forward camera images, member paths, or review metadata.
export function findBuildings(catalog,reviews,options={}) {
  const p=parameters(options)
  const warnings=new Set(catalog.warnings), eligible=eligiblePackages(catalog.packages,warnings)
  const index=reviewIndex(reviews)
  const terms=[...new Set(normalize(p.query).split(' ').filter(Boolean))], query=compact(p.query)
  const names=new Map(), rows=[]
  for(const pkg of catalog.packages) if(pkg.status==='enabled') {
    for(const a of pkg.assets??[]) if(a.type==='BuildingPrefab')
      names.set(a.name,(names.get(a.name)??0)+1)
  }
  for(const pkg of catalog.packages) {
    if(!eligible.has(pkg.id)) continue
    for(const a of pkg.assets??[]) {
      if(a.type!=='BuildingPrefab') continue
      const rotated=dimensions(a.lotCells,p)
      if(rotated===null) continue
      const review=index.get(JSON.stringify([pkg.id,String(pkg.version),a.id]))
      const collision=names.get(a.name)>1 || a.saveEvidence?.status==='ambiguous'
      if(!evidenceMatches(p.evidence,a,review,collision)) continue
      const term=matchTerms(a.name,review,terms,query)
      if(!term) continue
      if(collision) warnings.add('building-name-collision')
      if(a.saveEvidence?.status==='conflicting') warnings.add('conflicting-save-evidence')
      rows.push({pkg,a,review,rotated,collision,term})
    }
  }
  rows.sort((x,y)=>x.term.rank-y.term.rank || Number(x.collision)-Number(y.collision) ||
    compare(x.a.name,y.a.name)||compare(x.pkg.id,y.pkg.id)||compare(x.a.id,y.a.id))
  const page=rows.slice(p.offset,p.offset+p.limit)
  const matches=page.map(({pkg,a,review,rotated,collision,term})=>{
    const quote=term.excerpt??(p.evidence==='reviewed'?review.correction??review.visible?.[0]:null)
    return {name:a.name,assetId:a.id,packageId:pkg.id,packageName:pkg.name,version:pkg.version,
      lotCells:a.lotCells??null,rotated,nameCollision:collision,matchedFields:term.fields,
      reviewExcerpt:quote?quote.replace(/\s+/g,' ').trim().slice(0,180):null,
      reviewScope:review?.scope??null,reviewConfidence:review?.confidence??null,
      referencedBySave:a.referencedBySave??null,saveEvidence:a.saveEvidence??null,placementVerified:false}
  })
  const end=p.offset+matches.length
  return {total:rows.length,offset:p.offset,limit:p.limit,nextOffset:end<rows.length?end:null,
    warnings:[...warnings].sort(),matches}
}

export async function searchBuildings(options={}) {
  const p=parameters(options),m=readManifest()
  if(m.demo) throw Error('Load a city snapshot before searching the local inventory.')
  const prefabs=m.prefabs?JSON.parse(file(m,'prefabs')):undefined
  const places=m.places?JSON.parse(file(m,'places')):undefined
  const catalog=await scanInventory({includeAssets:true,originEvidence:true,prefabs,places})
  if(!prefabs) catalog.warnings.push('save-registry-unavailable')
  if(!places) catalog.warnings.push('mapped-buildings-unavailable')
  let reviews=[]
  try { reviews=readReviews() } catch { catalog.warnings.push('invalid-or-unreadable-local-reviews') }
  const report=findBuildings(catalog,reviews,p)
  if(readManifest().id!==m.id) throw Error('Map changed. Repeat the building search.')
  return {snapshot:m.id,...report}
}
