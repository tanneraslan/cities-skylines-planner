import {api} from './host.mjs'
import {esc} from './controls.mjs'

const fold=s=>String(s).normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().trim()
const tagOrder={personal:0,building:1,package:2}
const tagLabel={personal:'Your tag',building:'Building',package:'Package'}
const badge=(text,k,value)=>'<button type="button" class="bf-chip" data-remove="'+k+'" data-value="'+esc(value)+'" aria-label="Remove '+esc(text)+'">'+esc(text)+' ×</button>'
const selects={
  use:['Building use',['residential','Residential'],['mixed','Mixed use'],['commercial','Commercial'],['office','Office'],['industrial','Industrial'],['unknown','Unknown']],
  infill:['Placement',['true','Automatic rows'],['false','Manual only']],
  density:['Density',['low','Low'],['medium','Medium'],['high','High'],['unknown','Unknown']],
  position:['Frontage',['corner','Corner'],['center','Front / center'],['unknown','Unknown']],
  standalone:['Collection size',['single','Single building'],['many','Multiple buildings']]
}
function compact(o){
  return Object.fromEntries(Object.entries(o??{}).filter(([,v])=>Array.isArray(v)?v.length:v!=null&&v!==''))
}

export function mountBuildingFilters(form,{initial,onChange}={}){
  const host=document.createElement('details')
  host.className='buildingFilters'
  host.innerHTML='<summary></summary><div class="bf-wrap"></div>'
  const area=form.querySelector('.block-set')
  const choicesForForm=Object.entries(selects).filter(([k])=>!area||!['use','infill'].includes(k))
  if(area)area.append(host)
  else if(form.querySelector('.ip-controls'))form.querySelector('.ip-controls').before(host)
  else if(form.querySelector('[type=submit]'))form.querySelector('[type=submit]').before(host)
  else form.append(host)
  const summary=host.querySelector('summary'),wrap=host.querySelector('.bf-wrap')
  let active=structuredClone(initial??{}),catalog,pending=false,query=''
  let weights=new Map()
  const sources=()=>[...(active.groups??[]),...(active.collections??[])]
  const weighted=()=>area&&sources().length>1?Object.fromEntries(sources().map(id=>[id,weights.get(id)??1])):undefined
  function selected(){
    const ids=sources(),mix=weighted()
    return (mix?'<small>Mix weights · 2 and 1 gives roughly two to one</small>':'')+ids.map(id=>{
      const key=active.groups?.includes(id)?'groups':'collections'
      const item=catalog?.[key]?.find(c=>c.id===id)
      const title=item?item.name+(item.packageName?' · '+item.packageName:''):catalog?'Unavailable source':'Loading…'
      return '<div class="bf-selection">'+badge(title,key,id)+
        (mix?'<input type="number" required min="1" max="100" aria-label="'+esc('Weight for '+title)+'" data-weight="'+esc(id)+'" value="'+(weights.get(id)??1)+'">':'')+'</div>'
    }).join('')
  }
  const value=()=>structuredClone(compact(active))
  function title(){
    const n=Object.values(value()).reduce((sum,v)=>sum+(Array.isArray(v)?v.length:1),0)
    summary.textContent='Ploppable groups & filters'+(n?' · '+n+' active':'')
  }
  function changed(){
    title()
    if(host.open)render()
    onChange?.(value())
  }
  function list(){
    const holder=wrap.querySelector('[data-list]')
    if(!holder||!catalog)return
    const terms=fold(query).split(/\s+/).filter(Boolean)
    let html=''
    for(const [k,label] of [['groups','Ploppable groups'],['collections','Whole packs'],['tags','Tags']]){
      const rows=(catalog[k]??[]).filter(row=>(!area||k!=='collections'||row.eligible)&&!active[k]?.includes(row.id??row.name)&&
        terms.every(term=>fold([row.name,row.packageName,row.use,row.density,row.id,
          row.packageId==='cs2:game'?'base game':'',row.name.startsWith('North American')?'NA':''].join(' ')).includes(term)))
      if(!rows.length)continue
      if(k==='groups')rows.sort((a,b)=>Number(b.packageId==='cs2:game')-Number(a.packageId==='cs2:game')||a.name.localeCompare(b.name))
      else if(k==='collections')rows.sort((a,b)=>Number(!fold(a.name).startsWith(fold(query)))-Number(!fold(b.name).startsWith(fold(query)))||b.count-a.count)
      else rows.sort((a,b)=>Number(fold(a.name)!==fold(query))-Number(fold(b.name)!==fold(query))||
        tagOrder[a.scope]-tagOrder[b.scope]||b.count-a.count)
      html+='<section><b>'+label+' · '+rows.length+'</b><div class="bf-scroll">'+
        rows.map(r=>'<button type="button" title="'+esc(r.name+(r.id?' · '+r.id:''))+'" data-pick-filter="'+k+'" data-value="'+esc(r.id??r.name)+'">'+
          '<span>'+esc(r.name)+(area&&r.minDepth>+form.elements.depth.value?' · needs '+r.minDepth+' deep':'')+
          (r.packageName?'<em>'+esc(r.packageName+(r.use&&!fold(r.name).includes(r.use)?' · '+r.use:''))+'</em>':'')+'</span><small>'+(tagLabel[r.scope]?tagLabel[r.scope]+' · ':'')+(area?r.eligible??r.count:r.count).toLocaleString()+'</small></button>').join('')+'</div></section>'
    }
    holder.innerHTML=html||'<small>No other matches. Try a shorter term.</small>'
  }
  function render(){
    const focused=wrap.querySelector('[data-bf-search]')===document.activeElement
    wrap.innerHTML=selected()+'<div class="bf-chips">'+
      (active.tags??[]).map(t=>badge('#'+t,'tags',t)).join('')+(Object.keys(value()).length?'<button type="button" data-clear-filters>Clear filters</button>':'')+'</div>'+
      '<input type="search" maxlength="100" aria-label="Search collections and tags" placeholder="Search groups, packs or tags" data-bf-search value="'+esc(query)+'">'+
      '<small data-bf-status>'+(catalog?catalog.groups.length+' groups · '+(area?catalog.rowEligible:catalog.total).toLocaleString()+' buildings':'Reading local buildings…')+'</small>'+
      '<div class="bf-selects">'+choicesForForm.map(([k,[label,...choices]])=>
      '<label>'+label+'<select data-filter="'+k+'"><option value="">Any</option>'+choices.map(([v,t])=>
        '<option value="'+v+'">'+t+(catalog?.[k]?.[v]!=null?' · '+catalog[k][v].toLocaleString():'')+'</option>').join('')+'</select></label>').join('')+'</div>'+
      '<small>Match any selected source and all selected tags.</small><div data-list></div>'
    for(const select of wrap.querySelectorAll('select')){
      const key=select.dataset.filter,v=active[key]
      select.value=v==null?'':key==='standalone'?v?'single':'many':v
    }
    if(focused)wrap.querySelector('[data-bf-search]').focus()
    list()
  }
  async function load(){
    if(pending)return
    pending=true
    try{catalog=await api('building-facets');if(host.open)render()}
    catch(e){const status=wrap.querySelector('[data-bf-status]');if(status)status.textContent=e.message}
    finally{pending=false}
  }
  host.ontoggle=()=>{if(host.open){render();load()}}
  host.onkeydown=e=>{if(e.target.hasAttribute('data-bf-search')&&e.key==='Enter')e.preventDefault();e.stopPropagation()}
  host.oninput=e=>{
    e.stopPropagation()
    if(e.target.hasAttribute('data-bf-search')){query=e.target.value;list()}
    if(e.target.dataset.weight){weights.set(e.target.dataset.weight,+e.target.value);onChange?.(value())}
  }
  host.onchange=e=>{
    e.stopPropagation()
    const k=e.target.dataset.filter
    if(!k)return
    const v=e.target.value
    if(v)active[k]=k==='standalone'?v==='single':k==='infill'?v==='true':v
    else delete active[k]
    changed()
    wrap.querySelector('[data-filter="'+k+'"]')?.focus({preventScroll:true})
  }
  host.onclick=e=>{
    const button=e.target.closest('button')
    if(!button)return
    e.stopPropagation()
    const {clearFilters,pickFilter,remove,value:v}=button.dataset
    if(clearFilters!=null){active={};query='';weights.clear()}
    else if(remove)active[remove]=active[remove].filter(t=>t!==v)
    else if(pickFilter){
      const selected=active[pickFilter]??=[]
      if(pickFilter==='tags'?selected.length>=16:sources().length>=32){
        wrap.querySelector('[data-bf-status]').textContent='Remove a filter first.'
        return
      }
      // Selecting a narrower group replaces its own whole pack, leaving
      // unrelated picks untouched. Whole pack selection does the reverse.
      if(pickFilter==='groups'&&active.collections){
        const pkg=catalog.groups.find(g=>g.id===v)?.packageId
        active.collections=active.collections.filter(k=>k!==pkg)
      }else if(pickFilter==='collections'&&active.groups){
        active.groups=active.groups.filter(k=>catalog.groups.find(g=>g.id===k)?.packageId!==v)
      }
      if(!selected.includes(v))selected.push(v)
      if(pickFilter==='tags')query=''
    }
    changed()
    if(pickFilter){
      const search=wrap.querySelector('[data-bf-search]')
      search.focus({preventScroll:true})
      search.select()
    }
  }
  title()
  return {value,weights:()=>active.groups?.length?undefined:weighted(),
    groupWeights:()=>active.groups?.length?weighted():undefined,
    set(filters,w,g){weights=new Map(Object.entries(g??w??{}));active=structuredClone(filters??{});title();if(host.open)render()},
    reload(){catalog=null;if(host.open)load()}}
}

export function facetLabel(f){
  if(!f)return ''
  const access=({Front:'Front',FrontAndBack:'Front & rear',LeftCorner:'Left corner',RightCorner:'Right corner',
    LeftAndRightCorner:'Both corners',LeftAndBackCorner:'Left & rear corner',RightAndBackCorner:'Right & rear corner',
    All:'All sides',OnRoad:'On road',OnRoadArea:'Road area'})[f.access]??(f.position!=='unknown'?f.position:'')
  const use=f.rowUse==='mixed'?'Mixed use':f.rowUse?f.rowUse[0].toUpperCase()+f.rowUse.slice(1):''
  const density=f.density&&f.density!=='unknown'?f.density+' density'+(f.densitySource==='single home'?' (est.)':''):''
  return [f.rowEligible===false?'Manual only':'',use+(f.zoneHint?' (zone hint)':''),density,access,
    ...(f.creatorTags??[]).map(t=>'#'+t)].filter(Boolean).join(' · ')
}

export function mountTagEditor(container,asset,{snapshot,manualTags=[],onSave}={}){
  if(!asset?.assetId||!container)return
  let tags=manualTags.slice()
  const panel=document.createElement('details')
  panel.className='assetTagEditor'
  panel.innerHTML='<summary></summary><small>Separate tags with commas. Use “manual only” to keep this version out of rows or “infill” to include a custom building. Services stay manual.</small>'+
    '<input type="text" maxlength="1050" aria-label="Personal tags" placeholder="brick, corner, prewar">'+
    '<button type="button" data-save-tags>Save tags</button><small role="status"></small>'
  const input=panel.querySelector('input'),button=panel.querySelector('button'),status=panel.querySelector('[role=status]')
  function reflect(){
    input.value=tags.join(', ')
    panel.querySelector('summary').textContent=tags.length?'Tags · '+tags.join(', '):'Add tags'
  }
  reflect()
  panel.onclick=e=>e.stopPropagation()
  panel.oninput=e=>e.stopPropagation()
  panel.onkeydown=e=>{
    e.stopPropagation()
    if(e.target===input&&e.key==='Enter'){e.preventDefault();button.click()}
  }
  button.onclick=async()=>{
    const next=input.value.split(',').map(v=>v.trim()).filter(Boolean)
    if(next.length>16||next.some(t=>t.length>64)){status.textContent='Use up to 16 tags of 64 characters each.';return}
    button.disabled=input.disabled=true
    status.textContent='Checking the installed version…'
    const {packageId,version,assetId}=asset
    try{
      const result=await api('asset-tags',{snapshot,packageId,version:String(version),assetId,tags:next,previous:tags})
      tags=result.tags
      reflect()
      status.textContent='Saved locally.'
      onSave?.(tags)
      panel.open=false
    }catch(e){status.textContent=e.message}
    finally{button.disabled=input.disabled=false}
  }
  container.append(panel)
  return panel
}
