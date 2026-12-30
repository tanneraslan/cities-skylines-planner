import {createHash} from 'node:crypto'

// Display labels are deliberately separate from the exact member name used
// by the game and by the model, tag and review lookups.
const title=s=>s[0]?.toUpperCase()+s.slice(1)
const region=s=>s.replace(/^NA\b/,'North American').replace(/^EU\b/,'European')
const uncode=s=>s.replace(/_(?:Full|Object)(?:_Full)?_[a-f0-9]{8,32}.*$/i,'')
  .replace(/__[A-Za-z]\w*$/,'')
  .replace(/\b[a-f0-9]{24,32}\b/gi,'')
  .replace(/([a-z])([A-Z])/g,'$1 $2').replace(/([A-Z])([A-Z][a-z])/g,'$1 $2')
  .replace(/([a-z])(\d+)/g,'$1 $2').replace(/(\d)(?=Corner\b)/g,'$1 ')
  .replaceAll('_',' ').replace(/\s+/g,' ').trim()

export function prettyName(name){
  const coded=name.includes('_')
  const cleaned=uncode(name.replace(/(?:[_ -]+)\(?(?:l|lv|level)\s*\d+\)?(?=[_ -]|$)/ig,'')
    .replace(/(?:^|[_ -])\d+\s*[x×]\s*\d+(?=[_ -]|$)/gi,'')
    .replace(/_\d+D(?=_|$)/g,'')
    .replace(/_(?:[a-f0-9]{8,32})(?:_|$)/ig,' ')
    .replace(/^[A-Z]{2,5}\d*_(?=[A-Z][a-z])/,''))
    .replace(/\s+-\s*$/,'').replace(/\b0+(\d+)\b/g,'$1')
  if(!cleaned)return name.replaceAll('_',' ')
  if(!coded)return cleaned
  return cleaned.replace(/\b(Residential|Commercial|Office) (High|Low(?! Rent)|Medium)\b/g,'$2-density $1')
    .replace(/\bResidential Mixed\b/g,'Mixed use')
    .replace(/\bCorner ([LR])\b/g,(_,s)=>s==='L'?'Left corner':'Right corner')
}
export const humanZone=zone=>zone?region(uncode(zone))
  .replace(/\b(Residential|Commercial|Office) (High|Low(?! Rent)|Medium)\b/g,'$2-density $1')
  .replace(/\bResidential Mixed\b/g,'Mixed use'):null

export function category(pkg,a,f){
  const zoneName=humanZone(a.zoneName)
  const source=a.zoneName??a.zoneId??a.zoneGuid??[f.rowUse??'infill',f.density].join('/')
  const groupId=pkg.id+':group:'+createHash('sha256').update(source).digest('hex').slice(0,16)
  const kind=f.rowUse==='mixed'?'Mixed use':f.rowUse?title(f.rowUse):'Infill'
  const fallback=(f.density!=='unknown'?title(f.density)+'-density ':'')+kind
  const groupName=zoneName||fallback
  // Some mixed-use assets inherit a ResidentialLow template. Keep the
  // architectural name without advertising the donor zone as their use.
  const label=prettyName(a.name)
  const displayName=a.zoneUse==='mixed'
    ?label.replace(/\b(?:Low|Medium|High)-density Residential\b/g,'').replace(/\s+/g,' ').trim()||groupName
    :label
  return {displayName,groupName,groupId,zoneName}
}
