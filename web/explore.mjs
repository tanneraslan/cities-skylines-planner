import {button as b,esc,$,panel} from './ui.mjs'
import {evidenceLine} from './services.mjs'
import {facetLabel,mountBuildingFilters,mountTagEditor} from './building-filters.mjs'
import {api as companion} from './host.mjs'
import {picture,observeArt,assetTile,browseArt,pinAction,groupLevels} from './art.mjs'
import {memberRef} from '/asset-pin.mjs'

const options=(items,key)=>items.map(([v,t])=>'<option value="'+v+'" '+(key===v?'selected':'')+'>'+t+'</option>').join('')
export function buildingForm(s){
  const q=s.memberQuery??{}
  const fit=[q.width||'–',q.depth||'–'].join(' × ')
  const advanced=q.width||q.depth||q.evidence&&q.evidence!=='any'
  return '<form id="memberSearch"><input type="search" aria-label="Building, collection or tag" name="query" maxlength="100" value="'+esc(q.query)+'" placeholder="Building, collection or tag">'+
    '<details class="asset-options"><summary>Lot &amp; source'+(advanced?' · '+(q.width||q.depth?esc(fit)+' cells':'Filtered'):'')+'</summary>'+
    '<div class="row">'+['width','depth'].map(k=>'<label>'+ (k==='width'?'Width':'Depth')+' (cells)<input type="number" name="'+k+'" min="1" max="1023" value="'+esc(q[k])+'"></label>').join('')+'</div>'+
    '<label>Lot fit<select name="fit">'+options([['exact','Exact dimensions'],['within','Up to these dimensions']],q.fit)+'</select></label>'+
    '<label class="row"><input name="rotate" type="checkbox" '+(q.rotate==='false'?'':'checked')+'> Allow rotation</label>'+
    '<label>Evidence<select name="evidence">'+options([['any','All eligible candidates'],['referenced','In save registry'],['group-supported','Matching package group'],['placed','Observed in save'],['reviewed','Individual visual review']],q.evidence)+'</select></label>'+
    '</details><button class="primary" type="submit">Find buildings</button></form>'+
    '<div id="members"></div>'
}
const lotSize=a=>a.lotCells?a.lotCells.width+' × '+a.lotCells.depth+' cells'+(a.rotated?' · rotated':''):'Lot size unknown'

// Keep the original page indices even when the gallery hides other matches.
// Marking uses the same candidate action and review flow as the list.
function gallery(matches){
  const dialog=document.createElement('dialog')
  dialog.className='building-gallery'
  dialog.setAttribute('aria-label','Compare buildings')
  dialog.innerHTML='<div class="gallery-bar"><div><b>Building gallery</b>'+
    '<small>Select up to four on this page. Package covers may show other buildings.</small></div>'+
    '<button type="button" data-compare class="primary" disabled>Compare</button>'+
    '<button type="button" data-done>Close</button></div>'+
    '<div class="gallery-grid">'+matches.map((a,i)=>{
      const title=esc(a.facets.displayName||a.name)
      return '<article><label><input type="checkbox" aria-label="Compare '+title+'">'+picture+
        '<b>'+title+'</b><span>'+lotSize(a)+'</span><small>'+esc(a.packageName)+'</small>'+
        '<small>'+esc(facetLabel(a.facets)||a.facets.zoneName||'')+'</small>'+
        (a.nameCollision?'<small>Check package '+esc(a.packageId)+'</small>':'')+'</label>'+
        b('memberPin-'+i,'map-pin','Mark candidate','outline','Mark '+(a.facets.displayName||a.name))+'</article>'
    }).join('')+'</div>'
  const compare=dialog.querySelector('[data-compare]'),grid=dialog.querySelector('.gallery-grid')
  const cards=[...grid.querySelectorAll('article')],checks=cards.map(el=>el.querySelector('input'))
  let comparing=false
  function update(){
    const n=checks.filter(el=>el.checked).length
    if(!n)comparing=false
    compare.disabled=!n
    compare.textContent=comparing?'Show all':n===1?'Inspect':n?'Compare ('+n+')':'Compare'
    grid.classList.toggle('comparing',comparing)
    for(const [i,el] of checks.entries()){
      el.disabled=!el.checked&&n===4
      cards[i].hidden=comparing&&!el.checked
    }
  }
  dialog.onkeydown=e=>e.stopPropagation()
  dialog.onchange=e=>{
    if(comparing)compare.focus()
    update()
  }
  compare.onclick=()=>{comparing=!comparing;update();grid.scrollTop=0}
  dialog.onclick=e=>{
    if(e.target.closest('[data-done],[data-action]'))dialog.close()
  }
  document.body.append(dialog)
  dialog.showModal()
  const stop=observeArt(grid,matches.map(a=>memberRef(a)))
  dialog.onclose=()=>{stop();dialog.remove()}
  return dialog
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
  if(!s.members){
    const recent=s.plan.features.filter(f=>f.assetRef&&['draft','review','accepted'].includes(f.status)).slice(-12).reverse()
    if(s.memberError||s.city.demo||!recent.length){box.textContent=s.memberError||'';return}
    box.innerHTML='<h3>On your plan</h3><div class="asset-grid">'+recent.map(f=>
      '<button type="button" class="planned-thumb" data-action="select-'+esc(f.id)+'" title="Locate '+esc(f.name)+'">'+
        picture+'<span>'+esc(f.name)+'</span></button>').join('')+'</div>'
    const stop=observeArt(box,recent.map(f=>f.assetRef))
    s.closeMemberArt=()=>{stop();s.closeMemberArt=null}
    return
  }
  s.memberArt??=true
  const {offset,total,nextOffset,matches,warnings,limit}=s.members
  box.innerHTML='<div class="result-strip"><strong>'+total.toLocaleString()+(total===1?' candidate':' candidates')+'</strong>'+
    (offset?b('members-'+Math.max(0,offset-limit),'chevron-left','','','Previous'):'')+
    (nextOffset!=null?b('members-'+nextOffset,'chevron-right','','','Next'):'')+
    '<button type="button" data-refine>Filters</button></div>'+
    (!total?'<p>Try fewer words or remove a filter.</p>':s.members.textMatches===0?'<p>'+(matches[0]?.matchBoost?'Showing partial word matches.':'No word matches. Showing buildings that fit the lot and filters.')+'</p>':'')+
    (warnings.length?'<details class="scan-warning"><summary>'+(warnings.some(k=>k.startsWith('origin-census'))?'Some sources unverified':'Scan notes')+'</summary><small>'+esc(warnings.join(', '))+'</small></details>':'')+
    (matches.length?'<div class="finder-views"><button type="button" data-gallery>Compare</button>'+
      '<label class="row"><input type="checkbox" data-previews '+(s.memberArt?'checked':'')+'> Images</label></div>':'')+
    '<div class="asset-grid">'+matches.map((a,i)=>assetTile({
      name:a.facets.displayName||a.name,pack:a.packageName,
      notice:[a.nameCollision?'Duplicate name':'',a.facets.rowEligible===false?'Manual only':'',
        a.matchBoost<6&&s.members.textMatches!=null?(a.matchBoost?'Partial match':'Other candidate'):'',
        a.saveEvidence?.status==='conflicting'?'Source conflict':''].filter(Boolean).join(' · '),
      details:'<b>'+lotSize(a)+'</b><small>'+esc(a.facets.zoneName)+'</small><small>'+esc(facetLabel(a.facets))+'</small>'+
        evidenceLine(a)+(a.reviewExcerpt?'<p>'+esc(a.reviewExcerpt)+'</p>':'')+
        '<details><summary>Prefab details</summary><small>'+esc(a.name)+'</small><small>'+esc(a.packageId)+' · v'+esc(a.version)+'</small><small>'+esc(a.assetId)+'</small></details>',
      actions:pinAction('memberPin-'+i,a.facets.displayName||a.name)
    })).join('')+'</div>'
  box.querySelector('[data-refine]').onclick=()=>{
    form.closest('#contents').scrollTop=0
    form.querySelector('.buildingFilters summary').click()
  }
  const toggle=box.querySelector('[data-previews]')
  if(toggle){
    let stop,dialog
    box.querySelector('[data-gallery]').onclick=()=>{dialog=gallery(matches)}
    s.closeMemberArt=()=>{
      stop?.()
      if(dialog?.open)dialog.close()
      s.refreshMemberArt=s.closeMemberArt=null
    }
    s.refreshMemberArt=()=>{
      stop?.()
      box.querySelectorAll('figure.pinArt').forEach(el=>el.remove())
      if(!s.memberArt||!box.isConnected)return
      stop=browseArt(box,matches.map(a=>memberRef(a)))
    }
    toggle.onchange=()=>{s.memberArt=toggle.checked;s.refreshMemberArt()}
  }
  box.querySelectorAll('article.tile').forEach((el,i)=>{
    const a=matches[i]
    mountTagEditor(el.querySelector('.asset-facts'),a,{snapshot:s.city.id,manualTags:a.facets.manualTags,onSave:tags=>{
      a.facets.manualTags=tags
      form.filtersUI.reload()
      if(s.members?.matches===matches&&form.isConnected)findMembers(s,companion,0)
    }})
  })
  if(toggle){
    groupLevels(box,matches.map(a=>memberRef(a)),s.members)
    s.refreshMemberArt()
  }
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
      $('#members')?.scrollIntoView({block:'start'})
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
