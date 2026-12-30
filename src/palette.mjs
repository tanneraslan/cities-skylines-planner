import {memberRef} from './asset-pin.mjs'

// Width is measured along the edge facing the street. The angle is clockwise
// from map north in [east,south]. A quarter-turn requires actual side access.
const fold=text=>text.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim()
const signature=a=>JSON.stringify([a.packageId,a.assetId,String(a.version)])
export const assetFamily=a=>a.packageId+':'+a.name.toLowerCase()
  .replace(/[_ -]+\(?(?:l|lv|level)\s*\d+\)?(?=[_ -]|$)/g,'')
  .replace(/__(?:yard|straightcorner)\w+$/,'')
export function infillOptions(data){
  const {character='',query='',angle=0,rotate=false,width,depth}=data
  for(const n of [width,depth])if(!Number.isInteger(Number(n))||n<1||n>1023)throw Error('Enter whole cells from 1 to 1,023.')
  if(!Number.isFinite(Number(angle))||angle<0||angle>=360)throw Error('Use a bearing from 0 to 359.9°.')
  if(typeof character!=='string'||character.length>120||typeof query!=='string'||query.length>100)throw Error('Shorten the search terms.')
  return {width:Number(width),depth:Number(depth),angle:Number(angle),character:character.trim(),query:query.trim(),rotate:rotate===true}
}

export function rankInfill(matches,features,options){
  const {character,width,depth,rotate,angle}=infillOptions(options)
  const words=[...new Set(fold(character).split(' ').filter(Boolean))]
  const pins=new Map()
  for(const f of features){
    if(!f.assetRef||['archived','declined'].includes(f.status))continue
    const id=signature(f.assetRef)
    pins.set(id,[...(pins.get(id)??[]),f.name])
  }
  const seen=new Set(),choices=[]
  for(const a of matches){
    const id=signature(a)
    if(seen.has(id)||!a.lotCells)continue
    const {width:w,depth:d}=a.lotCells
    if(![w,d].every(n=>Number.isInteger(n)&&n>0))continue
    const sideways=w>width||d>depth
    if(sideways&&(!rotate||w>depth||d>width))continue
    seen.add(id)
    const span=sideways?d:w,back=sideways?w:d
    const terms=fold([a.name,a.facets?.displayName,a.packageName,a.facets?.groupName,a.facets?.zoneName,
      a.reviewExcerpt,...(a.facets?.tags??[])].join(' '))
    const hits=words.filter(word=>terms.includes(word))
    const repeats=pins.get(id)??[]
    const bearing=Math.round((angle+(sideways?90:0))*10)%3600/10
    // Character suggestions are only word matches. Among comparable matches
    // favor a clean street edge, known identity, no repeats and normal frontage.
    const score=(a.matchBoost??0)+hits.length*5+span/width+back/depth*.25-Number(!!a.nameCollision)*2-
      Number(!!repeats.length)*1.5-Number(sideways)*1.25
    choices.push({a,bearing,sideways,span,back,repeats,hits,score})
  }
  // Keep upgrades accessible, but show distinct facades first on a tie.
  const levels=new Map(),seenFamilies=new Map()
  for(const c of choices){
    const family=c.score+':'+assetFamily(c.a)
    const i=seenFamilies.get(family)??0
    seenFamilies.set(family,i+1)
    levels.set(c,i)
  }
  return choices.sort((a,b)=>b.score-a.score||levels.get(a)-levels.get(b))
}

export function infillPin({a,bearing,sideways,hits}){
  const {width,depth}=a.lotCells
  const rad=bearing*Math.PI/180,c=Math.cos(rad),s=Math.sin(rad)
  const frontageOffsetM=[-width*4,width*4].map(x=>[x*c+depth*4*s,x*s-depth*4*c])
  const note=[a.packageName+' · '+a.packageId+' · '+width+' × '+depth+' cells.',
    'Proposed frontage '+bearing+'° clockwise from north.'+(sideways?' Check side access.':''),
    hits.length?'Matched words · '+hits.join(', ')+'.':'','Check entry and placement in game.'].filter(Boolean).join(' ')
  // A saved pin is a player-facing title. Keep the exact prefab name and
  // package identity separately for Find It, overlays and later model loads.
  const title=a.facets?.displayName?.trim()||a.name
  const name=title.slice(0,120).replace(/[\ud800-\udbff]$/,'').trim()
  return {assetRef:{...memberRef(a),frontageOffsetM},name,note}
}
