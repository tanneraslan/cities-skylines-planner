import {z} from 'zod'
import {category} from './building-labels.mjs'

// The catalog's package labels and prefab names are clues. Preserve the source
// of a label so it never becomes a claim that a prefab can spawn on a zone.
export const tagText=z.string().trim().min(1).max(64).regex(/^[^,\x00-\x1f\x7f]+$/)
export const mixUses=['residential','mixed','commercial','office','industrial']
export const buildingFilters=z.strictObject({
  groups:z.array(z.string().trim().min(1).max(100)).max(32).optional(),
  collections:z.array(z.string().trim().min(1).max(100)).max(32).optional(),
  tags:z.array(tagText).max(16).optional(),
  use:z.enum([...mixUses,'unknown']).optional(),
  theme:z.enum(['NA','EU']).optional(),
  infill:z.boolean().optional(),
  density:z.enum(['low','medium','high','unknown']).optional(),
  position:z.enum(['corner','center','unknown']).optional(),
  standalone:z.boolean().optional()
})
const weight=z.number().int().min(1).max(100)
export const buildingMix=z.strictObject({
  groups:z.record(z.string().min(1).max(100),weight).refine(v=>Object.keys(v).length<=32).optional(),
  uses:z.partialRecord(z.enum(mixUses),weight).optional(),
  collections:z.record(z.string().min(1).max(100),weight).refine(v=>Object.keys(v).length<=32).optional()
})

export const assetKey=({packageId,version,assetId})=>JSON.stringify([packageId,String(version),assetId])
export const tagKey=text=>text.normalize('NFKD').replace(/\p{M}+/gu,'').toLowerCase().trim()
export function uniqueTags(tags){
  const terms=new Map()
  for(const tag of tags){
    const cleaned=tag.trim().replace(/\s+/g,' ')
    if(cleaned&&!terms.has(tagKey(cleaned)))terms.set(tagKey(cleaned),cleaned)
  }
  return [...terms.values()]
}
function tokens(s){
  return tagKey(s.replace(/([A-Z]+)([A-Z][a-z])/g,'$1 $2')
    .replace(/([a-z])([A-Z])/g,'$1 $2')).replace(/[^a-z]+/g,' ').trim()
}

const patterns={
  residential:/\b(?:residential|houses?|rowhouses?|townhouses?|townhomes?|homes?|apartments?|condos?|flats?|brownstones?|duplex(?:es)?)\b/,
  commercial:/\b(?:commercial|stores?|shops?|retail|storefronts?|restaurants?|grocer(?:y|ies))\b/,
  industrial:/\b(?:industrial|manufacturing|factor(?:y|ies)|warehouses?|foundr(?:y|ies))\b/,
  office:/\boffices?\b/,
  mixed:/\bmixed\b/
}
export function facetsFor(pkg,a,review,manualTags=[],standalone=false){
  const name=tokens(a.name)
  const zone=tokens(a.zoneName??'')
  const own=uniqueTags(manualTags)
  const ownKeys=own.map(tagKey)
  // Neither L1..L5 nor footprint size determines density. Explicit density
  // tokens are valid clues only in a zoning context (e.g. ResidentialLow02).
  const densityIn=s=>s.match(/\b(low|medium|high) density\b/)?.[1]??
    s.match(/\b(?:residential|commercial|industrial|office|mixed(?: use)?) (low(?! rent)|medium|high)\b/)?.[1]
  const personalDensity=ownKeys.find(t=>['low density','medium density','high density'].includes(t))?.split(' ')[0]
  // Mod zones that carry both homes and shops often reuse a "ResidentialLow"
  // template. Do not let that donor label override the zone's own semantics.
  const nameDensity=a.zoneUse==='mixed'?undefined:densityIn(name)
  const density=personalDensity??densityIn(zone)??nameDensity??(a.singleHome?'low':'unknown')
  const densitySource=personalDensity?'player':densityIn(zone)?'zone':nameDensity?'name':a.singleHome?'single home':null
  const actual=a.access
  const requirement=actual==='Front'||actual==='FrontAndBack'?'center':
    actual?.endsWith('Corner')||actual==='All'?'corner':actual?'unknown':null
  const position=requirement??ownKeys.find(t=>t==='corner'||t==='center')??
    (/\bcorner\b|\bmixed(?: use)? (?:left|right)\b/.test(name)?'corner':
      /\b(?:mixed(?: use)?|row|terrace|townhouse|rowhouse) (?:center|centre|middle)\b/.test(name)?'center':'unknown')
  const uncertain=/\b(no|non|not|without|formerly?|converted|unknown|unverified|decorative|fake)\b/.test(name)
  const label=name.replace(/\b(?:freight|power|engine|pump|fire|station|customs|light) house\b/g,'')
  const zoneUse=a.zoneUse??(patterns.mixed.test(zone)?'mixed':Object.keys(patterns).find(k=>patterns[k].test(zone)))
  const uses=Object.keys(patterns).filter(k=>ownKeys.includes(k)||zoneUse===k||a.propertyUse===k||(!zoneUse&&!uncertain&&patterns[k].test(label)))
  const role=a.role??'unknown'
  const manualUse=ownKeys.find(k=>mixUses.includes(k))
  const rowEligible=role!=='service'&&!ownKeys.includes('manual only')&&
    (role==='spawnable'||role==='property'||!!manualUse||ownKeys.includes('infill'))
  const rowUse=manualUse??zoneUse??a.propertyUse??(uses.includes('mixed')?'mixed':uses[0])
  const reviewTags=review?[...(review.style??[]),review.era].filter(t=>typeof t==='string'&&tagText.safeParse(t).success):[]
  const packageTags=(pkg.tags??[]).filter(t=>typeof t==='string'&&t!=='Prefab'&&t!=='Building'&&tagText.safeParse(t).success)
  const creatorTags=(a.creatorTags??[]).filter(t=>tagText.safeParse(t).success)
  const tags=uniqueTags([...own,...creatorTags,...reviewTags,...uses,...packageTags])
  const result={access:actual??null,density,densitySource,position,uses,role,rowEligible,rowUse,standalone,tags,manualTags:own,creatorTags,packageTags,reviewTags}
  // Only use explicit theme markers, never infer the continent from a creator.
  const labels=[a.zoneName,a.name].filter(Boolean)
  const theme=labels.map(s=>/^(?:North American|NA)(?:[ _-]|[A-Z])/.test(s)?'NA':
    /^(?:European|EU)(?:[ _-]|[A-Z])/.test(s)?'EU':null).find(Boolean)
  return {...result,...category(pkg,a,result),...(theme?{theme}:{})}
}

export function matchesFilters(facets,packageId,f={}){
  return ((!f.collections?.length&&!f.groups?.length)||f.collections?.includes(packageId)||
    (facets.rowEligible&&!!f.groups?.includes(facets.groupId)))&&
    (!f.use||f.use===(facets.rowUse??'unknown'))&&
    (!f.theme||f.theme===facets.theme)&&
    (f.infill==null||f.infill===facets.rowEligible)&&
    (!f.density||f.density===facets.density)&&
    (!f.position||f.position===facets.position)&&
    (f.standalone==null||f.standalone===facets.standalone)&&
    (!f.tags?.length||f.tags.every(tag=>facets.tags.some(v=>tagKey(v)===tagKey(tag))))
}

export function hasFilters(f={}){
  return !!(f.groups?.length||f.collections?.length||f.tags?.length||f.density||f.position||f.use||f.theme||
    typeof f.infill==='boolean'||typeof f.standalone==='boolean')
}
