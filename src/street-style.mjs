import {namedFloors} from './asset-pin.mjs'
import {rankInfill} from './palette.mjs'

// A package can contain many unrelated streets. A shared spawnable group can
// also contain player overrides. Keep both identities and the resolved use and
// density together. Some older vanilla assets only identify a region by name.
function identity(a){
  const {groupId,groupName,zoneName,rowUse:use,density}=a.facets
  const vanilla=a.packageId==='cs2:game'
  const label=[zoneName,groupName,a.name].join(' ')
  const region=/\b(?:North American|NA)(?:\b|_)/i.test(label)?'NA':
    /\b(?:European|EU)(?:\b|_)/i.test(label)?'EU':''
  const key=JSON.stringify([a.packageId,groupId,vanilla?region:'',density,use])
  return {key,groupId,use,density,vanilla,region}
}

function describe(g){
  const {packageName,packageId,facets}=g.sample
  const name=facets.groupName||facets.zoneName||'Infill'
  const pack=g.vanilla?(!/North American|European/i.test(name)&&g.region):packageName
  return {name:[pack,name].filter(Boolean).join(' · '),packageId,groupId:g.groupId,
    density:g.density,use:g.use,source:g.query||g.hits||g.useCue?'preference':
      g.held||g.previous?'row':g.nearby?'nearby':'default'}
}

function counts(ids){
  const n=new Map()
  for(const id of ids)n.set(id,(n.get(id)??0)+1)
  return n
}

// Called on the already filtered local catalog, once per street. Stick with
// an established street even when a narrow corner needs to remain vacant.
// For a fresh block prefer a group with usable dimensions and several widths.
export function streetStyle(matches,p,eligible=()=>true){
  const unchanged={matches,autoStyle:null}
  if(p.filters?.groups?.length||p.filters?.collections?.length>1||
     Object.values(p.mix??{}).some(weights=>Object.keys(weights??{}).length))return unchanged
  const anchors=p.anchors??[]
  const keep=new Set(anchors.map(l=>l.assetId))
  const held=counts(anchors.filter(l=>l.pinned||l.held||l.fields?.length).map(l=>l.assetId))
  const previous=counts((p.previous??[]).map(l=>l.assetId))
  const nearby=counts(p.nearby??[])
  const groups=new Map()
  // Read the same vocabulary as individual building search. Score character
  // independently of dimensions so the next, shorter street keeps the style.
  const cues=p.character?new Map(rankInfill(matches,[],{character:p.character,width:1023,depth:1023})
    .map(c=>[c.a,c.hits.length])):null
  for(const a of matches){
    if(!a.facets?.rowEligible||!a.lotCells||a.pinnedOnly||!eligible(a)||
       p.maxFloors&&(namedFloors(a.name)??Infinity)>p.maxFloors)continue
    const id=identity(a)
    let g=groups.get(id.key)
    if(!g){
      g={...id,sample:a,members:[],widths:new Set(),held:0,previous:0,nearby:0,query:0,hits:0}
      groups.set(id.key,g)
    }
    g.members.push(a)
    g.held+=held.get(a.assetId)??0
    g.previous+=previous.get(a.assetId)??0
    g.nearby+=nearby.get(a.assetId)??0
    g.query=Math.max(g.query,a.matchBoost??0)
    g.hits=Math.max(g.hits,cues?.get(a)??0)
    if(a.lotCells.width<=p.width&&a.lotCells.depth<=p.depth)g.widths.add(a.lotCells.width)
  }
  const choices=[]
  for(const g of groups.values()){
    if(!g.widths.size&&!g.held&&!g.previous&&!g.nearby)continue
    const home=g.use==='residential',us=g.region==='NA',medium=g.density==='medium'
    g.useCue=!!p.requestedUse&&p.requestedUse===g.use
    g.rank=[g.query,Number(g.useCue),g.hits,g.held,g.previous,g.nearby,
      Number(home),Number(us&&medium&&g.vanilla),Number(us),Number(medium),
      Number(g.region!=='EU'),Number(g.density!=='unknown'),g.widths.size,g.members.length]
    choices.push(g)
  }
  if(!choices.length)return unchanged
  const [best]=choices.sort((a,b)=>{
    for(let i=0;i<a.rank.length;i++)if(a.rank[i]!==b.rank[i])return b.rank[i]-a.rank[i]
    return a.key.localeCompare(b.key)
  })
  // Keep exact identities for validation, including a held selection from
  // another group. They may occupy their own slots only.
  const selected=new Set(best.members)
  const pool=matches.flatMap(a=>selected.has(a)?[a]:keep.has(a.assetId)?[{...a,pinnedOnly:true}]:[])
  return {matches:pool,autoStyle:describe(best)}
}
