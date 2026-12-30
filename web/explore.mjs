import {button as b,esc,$,panel} from './ui.mjs'
import {evidenceLine} from './services.mjs'
import {facetLabel,mountBuildingFilters,mountTagEditor} from './building-filters.mjs'
import {api as companion} from './host.mjs'
import {picture,observeArt} from './art.mjs'
import {memberRef} from '/asset-pin.mjs'

const options=(items,key)=>items.map(([v,t])=>'<option value="'+v+'" '+(key===v?'selected':'')+'>'+t+'</option>').join('')
export function buildingForm(s){
  const q=s.memberQuery??{}
  return '<form id="memberSearch"><label>Building, collection or tag<input name="query" maxlength="100" value="'+esc(q.query)+'" placeholder="e.g. roundhouse"></label>'+
    '<div class="row">'+['width','depth'].map(k=>'<label>'+ (k==='width'?'Width':'Depth')+' (cells)<input type="number" name="'+k+'" min="1" max="1023" value="'+esc(q[k])+'"></label>').join('')+'</div>'+
    '<label>Lot fit<select name="fit">'+options([['exact','Exact dimensions'],['within','Up to these dimensions']],q.fit)+'</select></label>'+
    '<label class="row"><input name="rotate" type="checkbox" '+(q.rotate==='false'?'':'checked')+'> Allow rotation</label>'+
    '<label>Evidence<select name="evidence">'+options([['any','All eligible candidates'],['referenced','In save registry'],['group-supported','Matching package group'],['placed','Observed in save'],['reviewed','Individual visual review']],q.evidence)+'</select></label>'+
    '<button class="primary" type="submit">Find buildings</button></form>'+
    '<p>Search words rank matches. Selected filters are required. Check unlocks and placement in game.</p><div id="members"></div>'
}
export function buildingResults(s){
  s.closeMemberArt?.()
  const box=$('#members')
  if(!box)return
  const form=$('#memberSearch')
  if(!form.filtersUI){
    const dirty=()=>{
      s.closeMemberArt?.()
      s.members=null
      s.memberPending=false
      s.memberError='Filters changed. Find buildings to refresh.'
      box.textContent=s.memberError
    }
    form.oninput=dirty
    form.filtersUI=mountBuildingFilters(form,{initial:s.memberFilters,onChange:filters=>{
      s.memberFilters=filters
      dirty()
    }})
  }
  if(s.memberPending){box.textContent='Checking local buildings…';return}
  if(!s.members){box.textContent=s.memberError||'';return}
  const {offset,total,nextOffset,matches,warnings,limit}=s.members
  box.innerHTML='<strong>'+total.toLocaleString()+(total===1?' candidate':' candidates')+'</strong>'+
    (!total?'<p>Try fewer words or remove a filter.</p>':s.members.textMatches===0?'<p>'+(matches[0]?.matchBoost?'Showing partial word matches.':'No word matches. Showing buildings that fit the lot and filters.')+'</p>':'')+
    (warnings.some(k=>k.startsWith('origin-census'))?'<p>Some package headers could not be checked.</p>':'')+
    (warnings.length?'<details><summary>Scan notes</summary><small>'+esc(warnings.join(', '))+'</small></details>':'')+
    '<div class="row">'+(offset?b('members-'+Math.max(0,offset-limit),null,'Previous'):'')+
    (nextOffset!=null?b('members-'+nextOffset,null,'Next'):'')+'</div>'+
    (matches.length?'<label class="row"><input type="checkbox" data-previews '+(s.memberArt?'checked':'')+'> Show previews</label>':'')+
    matches.map((a,i)=>'<article class="tile"><b>'+esc(a.facets.displayName||a.name)+'</b><small>'+
    esc([a.packageName,a.facets.zoneName].filter(Boolean).join(' · '))+'</small>'+
    (facetLabel(a.facets)?'<small>'+esc(facetLabel(a.facets))+'</small>':'')+
    (a.matchBoost<6&&s.members.textMatches!=null?'<small>'+(a.matchBoost?'Partial word match':'Other candidate')+'</small>':'')+
    (a.lotCells?'<p>'+a.lotCells.width+' × '+a.lotCells.depth+' cells'+(a.rotated?' · rotated':'')+'</p>':'<p>Lot size unknown</p>')+
    evidenceLine(a)+(a.nameCollision?'<p>Duplicate name. Check the package ID.</p>':'')+
    (a.reviewExcerpt?'<p>'+esc(a.reviewExcerpt)+'</p>':'')+
    '<details><summary>Prefab details</summary><small>'+esc(a.name)+'</small><small>'+esc(a.packageId)+' · v'+esc(a.version)+'</small><small>'+esc(a.assetId)+'</small></details>'+
    b('memberPin-'+i,'map-pin','Mark candidate','outline')+'</article>').join('')
  const toggle=box.querySelector('[data-previews]')
  if(toggle){
    let stop
    s.closeMemberArt=()=>{
      stop?.()
      s.refreshMemberArt=s.closeMemberArt=null
    }
    s.refreshMemberArt=()=>{
      stop?.()
      box.querySelectorAll('figure.pinArt').forEach(el=>el.remove())
      if(!s.memberArt||!box.isConnected)return
      box.querySelectorAll('article.tile').forEach(el=>el.insertAdjacentHTML('afterbegin',picture))
      stop=observeArt(box,matches.map(a=>memberRef(a)))
    }
    toggle.onchange=()=>{s.memberArt=toggle.checked;s.refreshMemberArt()}
    s.refreshMemberArt()
  }
  box.querySelectorAll('article.tile').forEach((el,i)=>{
    const a=matches[i]
    mountTagEditor(el,a,{snapshot:s.city.id,manualTags:a.facets.manualTags,onSave:tags=>{
      a.facets.manualTags=tags
      form.filtersUI.reload()
      if(s.members?.matches===matches&&form.isConnected)findMembers(s,companion,0)
    }})
  })
}
export async function findMembers(s,api,offset=0){
  const form=$('#memberSearch')
  if(!form||s.memberPending)return
  const q=new URLSearchParams(new FormData(form))
  q.set('rotate',String(form.elements.rotate.checked))
  q.set('filters',JSON.stringify(form.filtersUI.value()))
  q.set('match','best')
  for(const k of ['width','depth'])if(!q.get(k))q.delete(k)
  s.memberQuery=Object.fromEntries(q)
  q.set('offset',String(offset))
  const token=Symbol('search')
  s.members=null;s.memberError=null;s.memberPending=token
  const city=s.city
  buildingResults(s)
  try{
    const r=await api('buildings?'+q)
    if(s.memberPending===token&&city===s.city&&r.snapshot===s.city.id)s.members=r
  }catch(e){if(s.memberPending===token)s.memberError=e.message}
  finally{
    if(s.memberPending===token){
      s.memberPending=false
      buildingResults(s)
      $('#members')?.scrollIntoView({block:'nearest'})
    }
  }
}
const fmt=(n,unit='')=>Number.isFinite(n)?n.toLocaleString(undefined,{maximumFractionDigits:1})+unit:'Unknown'
export function regionPanel(r,title){
  const t=r.terrain,u=r.utilities,a=r.access
  const metric=(label,n)=>'<div><small>'+label+'</small><b>'+n+'</b></div>'
  const go=(key,label)=>b('surveyPoint-'+key,'scan',label,'line')
  const proximity=(key,name)=>a[key]?go(key,name+' · '+fmt(a[key].distance,' m')):'<p>No qualifying '+name.toLowerCase()+' found</p>'
  panel(title,'<div class="mark">Site survey · '+fmt(r.area/10000,' ha')+'</div>'+
    '<div class="metrics">'+metric('Water',fmt(t.waterPercent,'%'))+metric('Relief',fmt(t.relief,' m'))+
    metric('Dry land ≤ '+t.flatGrade+'% grade',fmt(t.flatPercent,'%'))+metric('Grid interval',fmt(t.step,' m'))+'</div>'+
    '<small>Relief includes the riverbed. Slopes use dry samples with neighbors on both axes.</small>'+
    (t.low?go('low','Low point · '+fmt(t.min,' m')):'')+(t.high?go('high','High point · '+fmt(t.max,' m')):'')+
    '<h3>Approaches within '+fmt(a.reach,' m')+'</h3>'+proximity('road','Road')+proximity('rail','Rail')+
    '<h3>Inside the outline</h3><div class="metrics">'+metric('Building lots or points',fmt(r.buildings?.count))+
    metric('Zoned cells',fmt(r.zoning?.cells))+metric('Power segments',fmt(u?.power))+metric('Pipe segments',fmt(u?.pipe))+'</div>'+
    Object.entries(r.zoning?.byKind??{}).map(([k,n])=>'<small>'+esc(k)+' · '+fmt(n)+' cells</small>').join('')+
    r.warnings.map(w=>'<p>'+esc(w)+'</p>').join('')+b('surveyFit','scan','Return to outline','outline'))
}
