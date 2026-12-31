import { z } from 'zod'
import { inventoryStamp,scanInventory } from '../tools/inventory/index.mjs'
import {vanillaPackage} from '../tools/inventory/vanilla.mjs'
import { dataRoot,file, readManifest } from './base.mjs'
import { readReviews } from './reviews.mjs'

import {statSync} from 'node:fs'
import {join} from 'node:path'
import {assetKey,buildingFilters,facetsFor,matchesFilters,hasFilters,tagKey} from './asset-tags.mjs'
import {editTags,readTags,writeTags} from './asset-tag-store.mjs'
export {buildingFilters}

const dimension=z.number().int().min(1).max(1023).optional()
export const buildingSearchSchema=z.strictObject({
  query:z.string().trim().max(100).default(''),
  character:z.string().trim().max(120).default(''),
  match:z.enum(['strict','prefer','best']).default('strict'),
  filters:buildingFilters.optional(),
  width:dimension,depth:dimension,fit:z.enum(['exact','within']).default('exact'),
  rotate:z.boolean().default(true),
  evidence:z.enum(['any','reviewed','referenced','placed','group-supported']).default('any'),
  offset:z.number().int().nonnegative().default(0),
  limit:z.number().int().min(1).max(40).default(20)
})
const normalize=s=>s.normalize('NFKD').replace(/\p{M}+/gu,'').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim()
const compact=s=>normalize(s).replaceAll(' ','')
const hasWord=(s,key)=>normalize(s.replace(/([A-Z]+)([A-Z][a-z])/g,'$1 $2')
  .replace(/([a-z])([A-Z])/g,'$1 $2')).split(' ').includes(key)
const compare=(a,b)=>a<b?-1:a>b?1:0

const poolSchema=buildingSearchSchema.extend({keepIds:z.array(z.string().max(128)).max(12).optional()})
function parameters(options,pool=false) {
  const p=(pool?poolSchema:buildingSearchSchema).parse(options)
  if(p.match!=='strict')return p
  if(p.query && compact(p.query).length<3) throw Error('Use at least three letters or digits for a building search.')
  if(!hasFilters(p.filters) && !p.query && !p.width && !p.depth && p.evidence==='any')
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

function entry(pkg,a,review,facets) {
  const phrases=[]
  if(review)for(const key of ['correction','visible','uses','style','era','access']){
    for(const text of [review[key]].flat())if(text)phrases.push({key,text,normalized:compact(text)})
  }
  return {pkg,a,review,facets,phrases,full:compact(a.name),packageName:compact(pkg.name??''),
    personal:[...facets.manualTags,...facets.creatorTags].map(compact),
    metadata:[...facets.tags,facets.position,facets.density,facets.housing,facets.groupName,facets.displayName].filter(t=>t&&t!=='unknown').map(compact)}
}

function matchTerms(row,terms,query,prefer) {
  const {full,phrases,personal,metadata,packageName}=row
  const fields=new Set()
  let excerpt=null,hits=0
  for(const term of terms){
    // A short regional prefix such as NA should not match "signature".
    const word=prefer&&term.length<3
    if(full.includes(term)&&(!word||hasWord(row.a.name,term)))fields.add('name')
    else if(personal.some(tag=>word?tag===term:tag.includes(term)))fields.add('tag')
    else{
      const phrase=phrases.find(p=>p.normalized.includes(term)&&(!word||hasWord(p.text,term)))
      if(phrase){fields.add(phrase.key);excerpt??=phrase.text}
      else if(!prefer)return null
      else if(packageName.includes(term)&&(!word||hasWord(row.pkg.name,term)))fields.add('collection')
      else if(metadata.some(tag=>word?tag===term:tag.includes(term)))fields.add('metadata')
      else continue
    }
    hits++
  }
  const rank=!terms.length||full===query?0:fields.size===1&&fields.has('name')?1:fields.has('name')?2:3
  const boost=!terms.length?0:full===query?7:hits===terms.length?6:4*hits/terms.length
  return {rank,fields:[...fields],excerpt,boost}
}

function addHousing(row,kind){
  if(!row.housingTypes){
    row.housingTypes=[]
    row.housing=kind
  }
  if(row.housing!==kind)row.housing=null
  if(kind&&!row.housingTypes.includes(kind))row.housingTypes.push(kind)
}
// The expensive work belongs to the inventory, not a single map selection.
// Keep one index, then apply the same identity, evidence and filters to each query.
function indexBuildings(catalog,reviews,tags){
  const warnings=new Set(catalog.warnings),eligible=eligiblePackages(catalog.packages,warnings)
  const index=reviewIndex(reviews),names=new Map(),rows=[],collections=[]
  const counts=new Map(),density={},position={},zoneHints=new Map()
  const groups=new Map(),candidates=[]
  let rowEligible=0
  for(const pkg of catalog.packages)if(pkg.status==='enabled'){
    for(const a of pkg.assets??[])if(a.type==='BuildingPrefab')names.set(a.name,(names.get(a.name)??0)+1)
  }
  for(const pkg of catalog.packages){
    if(!eligible.has(pkg.id))continue
    const assets=(pkg.assets??[]).filter(a=>a.type==='BuildingPrefab')
    if(!assets.length)continue
    const standalone=assets.length===1
    collections.push({id:pkg.id,name:pkg.name,count:assets.length,standalone,version:pkg.version})
    for(const a of assets){
      const key=assetKey({packageId:pkg.id,version:pkg.version,assetId:a.id})
      const review=index.get(key)
      const collision=names.get(a.name)>1||a.saveEvidence?.status==='ambiguous'
      const facets=facetsFor(pkg,a,review,tags.get(key),standalone)
      const item={pkg,a,review,facets,key,collision,pack:collections.at(-1)}
      candidates.push(item)
      if(facets.rowEligible&&a.zoneId&&a.role==='spawnable'){
        if(!zoneHints.has(a.zoneId))zoneHints.set(a.zoneId,{members:[],clues:new Set(),count:0})
        const group=zoneHints.get(a.zoneId)
        group.members.push(item)
        // A player's decision about one address must not label a whole zone.
        if(!facets.manualTags.length&&facets.rowUse){
          group.clues.add(facets.rowUse)
          group.count++
        }
      }
    }
  }
  // Resolve hints before indexing, so the group picker and the building
  // finder report the same use and count for the same set of assets.
  for(const {members,clues,count} of zoneHints.values()){
    if(count<5||clues.size!==1)continue
    for(const item of members)if(!item.facets.rowUse){
      const {pkg,a,review,facets}=item
      item.facets={...facetsFor(pkg,{...a,zoneUse:[...clues][0]},review,facets.manualTags,facets.standalone),zoneHint:true}
    }
  }
  const use={},infill={true:0,false:0},housing={row:0,'low-rent':0}
  for(const {pkg,a,review,facets,key,collision,pack} of candidates){
    const kind=facets.rowUse??'unknown'
    use[kind]=(use[kind]??0)+1
    infill[facets.rowEligible]++
    addHousing(pack,facets.housing)
    if(facets.housing)housing[facets.housing]++
    if(facets.rowEligible){
      rowEligible++
      if(!groups.has(facets.groupId))groups.set(facets.groupId,{id:facets.groupId,name:facets.groupName,
        packageId:pkg.id,packageName:pkg.name,zoneName:facets.zoneName,count:0,density:facets.density,use:facets.rowUse})
      const group=groups.get(facets.groupId)
      addHousing(group,facets.housing)
      if(facets.theme)for(const source of [group,pack]){
        source.themes??=[]
        if(!source.themes.includes(facets.theme))source.themes.push(facets.theme)
      }
      if(!collision&&a.lotCells&&!group.preview){
        group.preview={packageId:pkg.id,version:pkg.version,assetId:a.id,assetName:a.name,packageName:pkg.name}
        pack.preview??=group.preview
      }
      group.count++
      if(group.density!==facets.density)group.density='unknown'
      if(group.use!==facets.rowUse)group.use=null
      if(a.lotCells)group.minDepth=Math.min(group.minDepth??Infinity,a.lotCells.depth)
      pack.eligible=(pack.eligible??0)+1
      if(a.lotCells)pack.minDepth=Math.min(pack.minDepth??Infinity,a.lotCells.depth)
    }
    rows.push({...entry(pkg,a,review,facets),key,collision})
    density[facets.density]=(density[facets.density]??0)+1
    position[facets.position]=(position[facets.position]??0)+1
    for(const name of facets.tags){
      const k=tagKey(name)
      if(!counts.has(k))counts.set(k,{name,count:0,scope:'package'})
      const tag=counts.get(k)
      tag.count++
      if(facets.manualTags.includes(name))tag.scope='personal'
      else if(tag.scope==='package'&&!facets.packageTags.includes(name))tag.scope='building'
    }
  }
  const sort=(a,b)=>compare(tagKey(a.name),tagKey(b.name))||compare(a.id,b.id)
  return {rows,warnings:[...warnings],facets:{groups:[...groups.values()].sort(sort),collections:collections.sort(sort),use,infill,density,position,housing,rowEligible,
    tags:[...counts.values()].sort(sort),total:rows.length,standalone:collections.filter(c=>c.standalone).length}}
}

export function catalogFacets(catalog,reviews=[],tags=new Map()){
  return indexBuildings(catalog,reviews,tags).facets
}
// Count matching members, not averages or representative assets. Send only
// nonzero counts so the picker can reuse its catalog of artwork and labels.
function countFacets(index,filters){
  const groups=new Map(),collections=new Map(),tags=new Map()
  const examples=new Map()
  const add=(map,key)=>map.set(key,(map.get(key)??0)+1)
  const names=new Map(index.facets.tags.map(t=>[tagKey(t.name),t.name]))
  let total=0,rowEligible=0
  for(const {pkg,facets,a,collision} of index.rows){
    if(!matchesFilters(facets,pkg.id,filters))continue
    total++
    add(collections,pkg.id)
    if(facets.rowEligible){
      rowEligible++
      add(groups,facets.groupId)
      if(!collision&&a.lotCells&&!examples.has(facets.groupId))
        examples.set(facets.groupId,{packageId:pkg.id,version:pkg.version,assetId:a.id,assetName:a.name,packageName:pkg.name})
    }
    for(const name of facets.tags)add(tags,names.get(tagKey(name)))
  }
  return {total,rowEligible,groups:Object.fromEntries(groups),collections:Object.fromEntries(collections),
    tags:Object.fromEntries(tags),examples:Object.fromEntries(examples)}
}
export function catalogFacetCounts(catalog,filters={},reviews=[],tags=new Map()){
  return countFacets(indexBuildings(catalog,reviews,tags),buildingFilters.parse(filters))
}
export function findBuildings(catalog,reviews,options={},tags=new Map()){
  return matchesFor(indexBuildings(catalog,reviews,tags),parameters(options),false)
}
function matchesFor(index,p,pool) {
  const warnings=new Set(index.warnings)
  const terms=[...new Set(normalize(p.query).split(' ').filter(Boolean))],query=compact(p.query)
  const traits=[...new Set(normalize(p.character).split(' ').filter(t=>t.length>1))]
  const rows=[]
  for(const row of index.rows){
    const {a,pkg,review,collision,facets}=row
    const rotated=dimensions(a.lotCells,p)
    if(rotated===null||!evidenceMatches(p.evidence,a,review,collision))continue
    const pinnedOnly=!matchesFilters(facets,pkg.id,p.filters)
    if(pinnedOnly&&!p.keepIds?.includes(a.id))continue
    const term=matchTerms(row,terms,query,p.match!=='strict')
    if(!term)continue
    if(collision)warnings.add('building-name-collision')
    if(a.saveEvidence?.status==='conflicting')warnings.add('conflicting-save-evidence')
    // A visually good fit should also surface before paging through the first
    // batch. Never make a preferred text cue a hard geometric constraint.
    const coverage=p.match!=='strict'&&a.lotCells?
      (p.width?(rotated?a.lotCells.depth:a.lotCells.width)/p.width:0)+
      (p.depth?(rotated?a.lotCells.width:a.lotCells.depth)/p.depth*.25:0)-Number(rotated)*1.25:0
    const affinity=traits.length?matchTerms(row,traits,'',true).boost:0
    rows.push({a,pkg,review,collision,facets,rotated,pinnedOnly,term,coverage,affinity})
  }
  rows.sort((x,y)=>y.term.boost-x.term.boost||y.affinity-x.affinity||x.term.rank-y.term.rank||Number(x.collision)-Number(y.collision)||
    y.coverage-x.coverage||compare(x.a.name,y.a.name)||compare(x.pkg.id,y.pkg.id)||compare(x.a.id,y.a.id))
  // A direct lookup should stop at the strongest available tier. A row
  // solver in prefer mode needs the whole pool to fill the remaining gaps.
  if(!pool&&p.match==='best'&&terms.length&&rows.length){
    const threshold=rows[0].term.boost>=6?6:rows[0].term.boost>0?Number.EPSILON:
      p.width||p.depth?0:Infinity
    const stop=rows.findIndex(r=>r.term.boost<threshold)
    if(stop!==-1)rows.length=stop
  }
  const page=pool?rows:rows.slice(p.offset,p.offset+p.limit)
  const matches=page.map(({pkg,a,review,rotated,collision,term,facets,pinnedOnly})=>{
    const quote=term.excerpt??(p.evidence==='reviewed'?review.correction??review.visible?.[0]:null)
    return {name:a.name,assetId:a.id,packageId:pkg.id,packageName:pkg.name,version:pkg.version,
      lotCells:a.lotCells??null,rotated,nameCollision:collision,matchedFields:term.fields,
      facets,matchBoost:term.boost,...(pinnedOnly?{pinnedOnly}:{}),
      reviewExcerpt:pool&&review?[review.correction,...review.visible,...review.uses,...review.style,review.era].join(' '):
        quote?quote.replace(/\s+/g,' ').trim().slice(0,180):null,
      ...(pool&&review?{reviewUses:review.correction?[review.correction]:review.uses}:{}),
      reviewScope:review?.scope??null,reviewConfidence:review?.confidence??null,
      referencedBySave:a.referencedBySave??null,saveEvidence:a.saveEvidence??null,placementVerified:false}
  })
  const end=p.offset+matches.length
  return {total:rows.length,offset:p.offset,limit:p.limit,nextOffset:end<rows.length?end:null,
    ...(p.match!=='strict'&&terms.length?{textMatches:rows.filter(r=>r.term.boost>=6).length}:{}),
    warnings:[...warnings].sort(),matches}
}

async function build(m) {
  const prefabs=m.prefabs?JSON.parse(file(m,'prefabs')):undefined
  const places=m.places?JSON.parse(file(m,'places')):undefined
  const catalog=await scanInventory({includeAssets:true,originEvidence:true,prefabs,places})
  try{
    const base=await vanillaPackage(prefabs,catalog.packages)
    if(base)catalog.packages.push(base)
    else catalog.warnings.push('base-game-not-found')
  }catch{catalog.warnings.push('base-game-layout-unsupported')}
  if(!prefabs)catalog.warnings.push('save-registry-unavailable')
  if(!places)catalog.warnings.push('mapped-buildings-unavailable')
  let reviews=[],tags=new Map()
  try{reviews=readReviews()}catch{catalog.warnings.push('invalid-or-unreadable-local-reviews')}
  try{tags=readTags(dataRoot)}catch{catalog.warnings.push('unreadable-building-tags')}
  return {places,...indexBuildings(catalog,reviews,tags)}
}
function stamp(name){
  const s=statSync(join(dataRoot,name),{throwIfNoEntry:false})
  return s?[s.ino,s.size,s.mtimeMs,s.ctimeMs].join(':'):'-'
}
let cache
async function current(fresh=false){
  const m=readManifest()
  if(m.demo)throw Error('Load a city snapshot before searching the local inventory.')
  const key=[m.id,await inventoryStamp(),stamp('asset-reviews.json'),stamp('building-tags.sqlite')].join('|')
  if(fresh||key!==cache?.key||Date.now()-cache.created>30000){
    const pending={key,created:Date.now(),data:build(m)}
    cache=pending
    pending.data.catch(()=>{if(cache===pending)cache=null})
  }
  const index=await cache.data
  if(readManifest().id!==m.id)throw Error('Map changed. Repeat the building search.')
  return {index,snapshot:m.id}
}

export async function buildingFacets(){
  const {index,snapshot}=await current()
  return {snapshot,...index.facets,warnings:index.warnings}
}
export async function buildingFacetCounts(filters={}){
  const input=buildingFilters.parse(filters)
  const {index,snapshot}=await current()
  return {snapshot,...countFacets(index,input)}
}
export async function saveAssetTags(input){
  const edit=editTags.parse(input)
  const {snapshot,index}=await current(true)
  if(edit.snapshot!==snapshot)throw Error('Map changed. Reopen the building.')
  const candidates=index.rows.filter(row=>row.key===assetKey(edit))
  if(candidates.length!==1)throw Error('No unique match in this playset. Search again.')
  const result=writeTags(dataRoot,edit)
  cache=null
  return {...result,snapshot}
}
export function searchBuildings(options={}){return scanBuildings(options,false)}
export function searchBuildingPool(options){return scanBuildings(options,true)}
async function scanBuildings(options,pool){
  const p=parameters(options,pool),{index,snapshot}=await current()
  const report=matchesFor(index,p,pool)
  if(pool)return {snapshot,places:index.places,warnings:report.warnings,matches:report.matches}
  return {snapshot,...report}
}
