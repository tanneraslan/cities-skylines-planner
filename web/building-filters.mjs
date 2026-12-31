import {api} from './host.mjs'
import {esc,icon} from './controls.mjs'
import {picture,observeArt} from './art.mjs'

const fold=s=>String(s).normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().trim()
const tagOrder={personal:0,building:1,package:2}
const tagLabel={personal:'Your tag',building:'Building',package:'Package'}
const badge=(text,k,value)=>'<button type="button" class="bf-chip" data-remove="'+k+'" data-value="'+esc(value)+'" aria-label="Remove '+esc(text)+'">'+esc(text)+' ×</button>'
const selects={
  infill:['Placement',['true','Automatic rows'],['false','Manual only']],
  standalone:['Collection size',['single','Single building'],['many','Multiple buildings']]
}
const dimensions={lotWidth:'Lot width',lotDepth:'Lot depth',level:'Building level'}
const uses={residential:'Residential',commercial:'Commercial',mixed:'Mixed use',office:'Office',industrial:'Industrial'}
const operators={eq:['=','Exactly'],gte:['≥','At least'],lte:['≤','At most']}
const housing={row:'Row homes','low-rent':'Low rent'}
const corner={left:'Left corner',center:'Front',right:'Right corner',corner:'Either corner',unknown:'Unknown frontage'}
function cornerArt(k){
  const curb={left:'M4 3V20H21',center:'M3 20H21',right:'M20 3V20H3',corner:'M4 3V20H20V3'}[k]
  return curb?'<svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="4" width="10" height="13" rx="1" fill="#d4e3ea"/><path d="'+curb+'" fill="none" stroke="#6ce5ff" stroke-width="2.4"/></svg>':'?'
}
function compact(o){
  return Object.fromEntries(Object.entries(o??{}).filter(([,v])=>Array.isArray(v)?v.length:v!=null&&v!==''))
}

const symbols={residential:'ZoneResidential',commercial:'ZoneCommercial',mixed:'ZoneResidentialMixed',office:'ZoneOffice',industrial:'ZoneIndustrial'}
const categoryIcons={groups:'layers',collections:'package',tags:'tag'}
const labels={groups:'Groups',collections:'Packs',tags:'Tags'}
const themes={NA:'North American',EU:'European'}
const themeOf=r=>r.themes?.length===1?r.themes[0]:/^North American\b/i.test(r.name)?'NA':/^European\b/i.test(r.name)?'EU':''
const gameImages=new Map()
function gameImage(name){
  if(!gameImages.has(name))gameImages.set(name,api('game-icon?id='+encodeURIComponent(name))
    .then(b=>b instanceof Blob&&b.type==='image/svg+xml'?URL.createObjectURL(b):null).catch(()=>null))
  return gameImages.get(name)
}
const sprite=(name,fallback)=>'<span class="bf-icon" data-sprite="'+esc(name)+'">'+icon(fallback)+'</span>'
function paintSprites(root){
  for(const node of root.querySelectorAll('[data-sprite]')){
    const key=node.dataset.sprite
    gameImage(key).then(url=>{if(url&&node.isConnected){node.firstChild.src=url;node.classList.add('native')}})
  }
}
function zoneIcon(r){
  if(r.housing)return sprite(r.housing==='row'?'ZoneResidentialMediumRow':'ZoneResidentialLowRent','building-2')
  const base=symbols[r.use]||'ZoneResidential'
  const tier=['low','medium','high'].includes(r.density)?r.density:''
  const type=base+(tier&&(['residential','commercial','office'].includes(r.use))&&
    (r.use==='residential'||tier!=='medium')?tier[0].toUpperCase()+tier.slice(1):'')
  return sprite(themeOf(r)==='NA'&&['commercial','residential','mixed'].includes(r.use)&&type!=='ZoneResidential'&&type!=='ZoneCommercial'
    ?type.replace('Zone','ZoneNA'):type,'building-2')
}
export function mountBuildingFilters(form,{initial,onChange}={}){
  const host=document.createElement('details')
  host.className='buildingFilters'
  host.innerHTML='<summary></summary><div class="bf-wrap" popover="manual" role="dialog" aria-label="Building library"></div>'
  const area=form.querySelector('.block-set')
  if(area)area.prepend(host)
  else if(form.querySelector('.ip-controls'))form.querySelector('.ip-controls').before(host)
  else if(form.querySelector('[type=submit]'))form.querySelector('[type=submit]').before(host)
  else form.append(host)
  const summary=host.querySelector('summary'),wrap=host.querySelector('.bf-wrap')
  let active=structuredClone(initial??{}),catalog,pending=false,query='',tab='groups',stopArt,autoName=''
  let weights=new Map(),edited=false
  let countKey='',counts,timer
  const sources=()=>[...(active.groups??[]),...(active.collections??[])]
  const weighted=()=>area&&sources().length>1?Object.fromEntries(sources().map(id=>[id,weights.get(id)??1])):undefined
  const value=()=>structuredClone(compact(active))
  const row=(k,id)=>catalog?.[k]?.find(c=>c.id===id)
  function selected(){
    const mix=weighted()
    return sources().map(id=>{
      const key=active.groups?.includes(id)?'groups':'collections'
      const item=row(key,id)
      const title=item?item.name+(item.packageName?' · '+item.packageName:''):catalog?'Unavailable source':'Loading…'
      return '<div class="bf-selection">'+badge(title,key,id)+
        (mix?'<input type="number" required min="1" max="100" aria-label="'+esc('Weight for '+title)+'" data-weight="'+esc(id)+'" value="'+(weights.get(id)??1)+'">':'')+'</div>'
    }).join('')+(active.tags??[]).map(t=>badge('#'+t,'tags',t)).join('')
  }
  function title(){
    const n=Object.values(value()).reduce((sum,v)=>sum+(Array.isArray(v)?v.length:1),0)
    const first=row('groups',active.groups?.[0])??row('collections',active.collections?.[0])
    const traits=[themes[active.theme],housing[active.housing]||active.density,active.use,corner[active.position]].filter(Boolean).join(' · ')
    const title=first?first.name+(sources().length>1?' + '+(sources().length-1):''):
      traits||autoName||(n?n+' filters':area?'Auto · One street style':'All buildings')
    summary.innerHTML=icon('layout-grid')+'<span><strong>Building library</strong><small>'+esc(title)+'</small></span>'+icon('sliders-horizontal')
    summary.title=title
  }
  const press=(attr,txt,art,on,caption='')=>'<button type="button" '+attr+' aria-pressed="'+!!on+'" aria-label="'+esc(txt)+'" title="'+esc(txt)+'">'+art+esc(caption)+'</button>'
  // Keep alternative sources browsable. Narrow the member counts by the
  // actual prefab properties rather than the pack's representative image.
  function recount(){
    const {groups,collections,...constraints}=value()
    const key=Object.keys(constraints).length?JSON.stringify(area?{...constraints,infill:true}:constraints):''
    if(key===countKey)return
    clearTimeout(timer)
    countKey=key
    counts=null
    if(!key)return
    const current=catalog
    timer=setTimeout(async()=>{
      try{
        const result=await api('building-facet-counts?filters='+encodeURIComponent(key))
        if(current!==catalog||key!==countKey)return
        if(result.snapshot!==catalog.snapshot)throw Error('Map changed')
        counts=result
        if(host.open)list()
      }catch{
        if(host.open&&current===catalog&&key===countKey){
          wrap.querySelector('[data-bf-status]').textContent='Counts unavailable'
          countKey=''
        }
      }
    },110)
  }
  function list(){
    const holder=wrap.querySelector('[data-list]')
    stopArt?.()
    if(!holder||!catalog)return
    recount()
    const terms=fold(query).split(/\s+/).filter(Boolean),refs=[]
    let html='',count=0
    for(const k of terms.length?Object.keys(labels):[tab]){
      const rows=(catalog[k]??[]).filter(r=>(!area||k!=='collections'||r.eligible)&&
        (counts?counts[k]?.[r.id??r.name]>0:
          (k==='tags'||!active.theme||r.themes?.includes(active.theme)||themeOf(r)===active.theme)&&
          (k!=='groups'||(!active.density||active.density===r.density)&&(!active.use||active.use===r.use))&&
          (k==='tags'||!active.housing||r.housingTypes?.includes(active.housing)))&&
        terms.every(term=>fold([r.name,r.packageName,r.use,r.density,housing[r.housing],r.id,themeOf(r),r.packageId==='cs2:game'?'base game vanilla':''].join(' ')).includes(term)))
      if(!rows.length)continue
      if(k==='groups')rows.sort((a,b)=>Number(b.packageId==='cs2:game')-Number(a.packageId==='cs2:game')||
        Number(themeOf(b)==='NA')-Number(themeOf(a)==='NA')||a.name.localeCompare(b.name))
      else if(k==='collections')rows.sort((a,b)=>Number(!fold(a.name).startsWith(fold(query)))-Number(!fold(b.name).startsWith(fold(query)))||b.count-a.count)
      else rows.sort((a,b)=>Number(fold(a.name)!==fold(query))-Number(fold(b.name)!==fold(query))||
        tagOrder[a.scope]-tagOrder[b.scope]||b.count-a.count)
      count+=rows.length
      if(terms.length)html+='<b>'+labels[k]+' · '+rows.length+'</b>'
      html+='<div class="bf-grid '+k+'">'+rows.map(r=>{
        const id=r.id??r.name,n=counts?counts[k][id]:area?r.eligible??r.count:r.count
        const label=r.name+(r.packageName?' · '+r.packageName:'')+' · '+n.toLocaleString()+
          (area&&r.minDepth>+form.elements.depth.value?' · needs '+r.minDepth+' cells deep':'')
        const selected=active[k]?.includes(id)
        const attr='data-pick-filter="'+k+'" data-value="'+esc(id)+'"'
        if(k==='tags')return press(attr,label+' · '+(tagLabel[r.scope]||'Tag'),icon('tag'),selected,r.name)
        const preview=k==='groups'&&counts?counts.examples?.[id]:k==='collections'&&r.id.startsWith('pdx_mods:')?
          {...r.preview,packageId:r.id,packageName:r.name,version:r.version,packIcon:true}:r.preview
        if(preview)refs.push(preview)
        const name=k==='groups'?r.name.replace(/^(North American|European) /,'')
          .replace(/(Low|Medium|High)-density Residential Row/,'$1 · Row homes'):r.name
        const custom=r.packageName&&r.packageId!=='cs2:game'
        const badge=themeOf(r)
        const art='<span class="bf-thumb">'+(preview?picture:'')+(k==='groups'?zoneIcon(r):icon('package'))+
          (badge?sprite(badge,'globe-2'):'')+'<small>'+n.toLocaleString()+'</small></span>'
        return press(attr,label,art+'<span class="bf-caption">'+esc(custom?r.packageName:name)+'</span>'+
          (r.packageName?'<small>'+esc(custom?name:badge?themes[badge]:r.packageName)+'</small>':''),selected)
      }).join('')+'</div>'
    }
    holder.innerHTML=html||'<p>No matches. Try another source or clear filters.</p>'
    wrap.querySelector('[data-bf-status]').textContent=count+' '+(terms.length?'matches':labels[tab].toLowerCase())+
      (counts?' · '+counts.total.toLocaleString()+(counts.total===1?' building':' buildings'):countKey?' …':'')
    paintSprites(holder)
    if(refs.length)stopArt=observeArt(holder,refs)
  }
  function controls(){
    const bar=wrap.querySelector('.bf-tools')
    bar.innerHTML='<div class="bf-tabs">'+Object.keys(labels).map(k=>press('data-tab="'+k+'"',labels[k],icon(categoryIcons[k]),k===tab,labels[k])).join('')+
      '<span class="bf-break"></span>'+
      Object.entries(themes).map(([k,name])=>press('data-theme="'+k+'"',name+' theme',sprite(k,'globe-2'),active.theme===k,k)).join('')+'</div>'+
      '<div class="bf-types">'+Object.entries(symbols).map(([k,name])=>press('data-kind="'+k+'"',uses[k],sprite(name,'building-2'),active.use===k)).join('')+
      '<span class="bf-break"></span>'+['low','row','medium','low-rent','high'].map(k=>housing[k]?
        press('data-housing="'+k+'"',housing[k],zoneIcon({housing:k}),active.housing===k,k==='row'?'Row':'Low rent'):
        press('data-tier="'+k+'"',k+' density',zoneIcon({name:'',use:'residential',density:k}),active.density===k,k[0].toUpperCase()+k.slice(1))).join('')+
      press('data-more','More filters',icon('sliders-horizontal'),!wrap.querySelector('.bf-selects').hidden)+'</div>'
    wrap.querySelector('.bf-criteria').innerHTML=Object.entries(dimensions).map(([k,label])=>{
      const rule=active[k],limit=k==='level'?5:128
      const [symbol,op]=operators[rule?.op??'eq']
      const step=(delta,txt,art,off)=>'<button type="button" data-step="'+delta+'" data-field="'+k+'" title="'+txt+' '+label.toLowerCase()+'" aria-label="'+txt+' '+label.toLowerCase()+'" '+(off?'disabled':'')+'>'+art+'</button>'
      return '<div><span>'+label+'</span>'+step('op',op+' · change comparison for',symbol,false)+
        step('-1','Decrease','−',!rule)+step('clear','Reset',rule?.value??'Any',!rule)+step('1','Increase','+',rule?.value>=limit)+'</div>'
    }).join('')+'<div><span>Corner</span>'+Object.entries(corner).map(([k,label])=>press('data-corner="'+k+'"',label,cornerArt(k),active.position===k)).join('')+'</div>'+
      '<div class="bf-unknown"><span>Unknown</span>'+press('data-kind="unknown"','Unknown building use','',active.use==='unknown','Use')+
      press('data-tier="unknown"','Unknown density','',active.density==='unknown','Density')+'</div>'
    paintSprites(bar)
    wrap.querySelector('.bf-chips').innerHTML=selected()
    for(const select of wrap.querySelectorAll('select')){
      const key=select.dataset.filter,v=active[key]
      select.value=v==null?'':key==='standalone'?v?'single':'many':v
    }
    wrap.querySelector('[data-clear-filters]').disabled=!Object.keys(value()).length&&!query
  }
  function changed(refresh=true){
    edited=true
    title()
    if(host.open){
      controls()
      if(refresh)list()
      else for(const btn of wrap.querySelectorAll('[data-pick-filter]'))
        btn.setAttribute('aria-pressed',String(!!active[btn.dataset.pickFilter]?.includes(btn.dataset.value)))
    }
    onChange?.(value())
  }
  function render(){
    const extra=!!(active.infill!=null||active.position||active.standalone!=null||active.use==='unknown'||active.density==='unknown'||Object.keys(dimensions).some(k=>active[k]))
    wrap.innerHTML='<div class="bf-main"><div class="bf-top">'+icon('search')+'<input type="search" maxlength="100" aria-label="Search collections and tags" placeholder="Search groups, packs or tags" data-bf-search value="'+esc(query)+'">'+
      '<button type="button" data-clear-filters title="Clear filters">'+icon('rotate-ccw')+'Reset</button><button type="button" data-close title="Close library" aria-label="Close library">'+icon('x')+'</button></div>'+
      '<div class="bf-tools"></div>'+
      '<div class="bf-chips"></div><div data-list></div><div class="bf-foot"><span data-bf-status>Loading…</span>'+
      '<span class="bf-break"></span><small>'+(area?'Select groups to mix styles':'Select sources and tags')+'</small><button type="button" data-close data-apply>'+(area?'Apply to preview':'Done')+'</button></div></div>'+
      '<section class="bf-selects" '+(extra?'':'hidden')+' aria-label="Filters"><strong>Filters</strong><div class="bf-criteria"></div>'+
      Object.entries(selects).filter(([k])=>!area||k!=='infill').map(([k,[label,...choices]])=>
      '<label>'+label+'<select data-filter="'+k+'"><option value="">Any</option>'+choices.map(([v,t])=>
        '<option value="'+v+'">'+t+'</option>').join('')+'</select></label>').join('')+'</section>'
    controls();list()
  }
  async function load(){
    if(pending||catalog)return
    pending=true
    try{catalog=await api('building-facets');title();if(host.open){controls();list()}}
    catch(e){const status=wrap.querySelector('[data-bf-status]');if(status)status.textContent=e.message}
    finally{pending=false}
  }
  function close(){
    const invalid=wrap.querySelector('input:invalid')
    if(invalid){invalid.reportValidity();return false}
    host.open=false
    if(wrap.matches(':popover-open'))wrap.hidePopover()
    stopArt?.()
    summary.focus({preventScroll:true})
    return true
  }
  host.ontoggle=()=>{
    if(!host.open){stopArt?.();if(wrap.matches(':popover-open'))wrap.hidePopover();return}
    render();wrap.showPopover();load()
    wrap.querySelector('[data-bf-search]').focus({preventScroll:true})
  }
  host.onkeydown=e=>{
    if(e.key==='Escape'){e.preventDefault();close()}
    if(e.target.hasAttribute('data-bf-search')&&e.key==='Enter')e.preventDefault()
    e.stopPropagation()
  }
  host.oninput=e=>{
    e.stopPropagation()
    if(e.target.hasAttribute('data-bf-search')){
      query=e.target.value
      wrap.querySelector('[data-clear-filters]').disabled=false
      list();wrap.querySelector('[data-list]').scrollTop=0
    }
    if(e.target.dataset.weight){
      edited=true
      weights.set(e.target.dataset.weight,+e.target.value)
      onChange?.(value())
    }
  }
  const filter=(k,v)=>{
    if(v&&k==='housing'){delete active.density;if(active.use!=='residential')delete active.use}
    if(v&&(k==='density'||k==='use'&&v!=='residential'))delete active.housing
    if(v)active[k]=k==='standalone'?v==='single':k==='infill'?v==='true':v
    else delete active[k]
    changed()
  }
  host.onchange=e=>{
    e.stopPropagation()
    const k=e.target.dataset.filter
    if(k)filter(k,e.target.value)
  }
  host.onclick=e=>{
    const button=e.target.closest('button')
    if(!button)return
    e.stopPropagation()
    const d=button.dataset,{clearFilters,pickFilter,remove,value:v}=d
    if(d.close!=null){
      if(close()&&area&&d.apply!=null&&edited){
        edited=false
        form.requestSubmit()
      }
      return
    }
    if(d.more!=null){
      const extra=wrap.querySelector('.bf-selects')
      extra.hidden=!extra.hidden;button.setAttribute('aria-pressed',String(!extra.hidden));return
    }
    if(d.theme)return filter('theme',active.theme===d.theme?'':d.theme)
    if(d.housing)return filter('housing',active.housing===d.housing?'':d.housing)
    if(d.corner)return filter('position',active.position===d.corner?'':d.corner)
    if(d.step){
      const rule=active[d.field]??{op:'eq',value:0}
      if(d.step==='op'){
        rule.op=({eq:'gte',gte:'lte',lte:'eq'})[rule.op]
        rule.value||=1
      }else rule.value=d.step==='clear'?0:rule.value+Number(d.step)
      filter(d.field,rule.value?rule:null)
      wrap.querySelector('[data-step="'+d.step+'"][data-field="'+d.field+'"]').focus({preventScroll:true})
      return
    }
    if(d.tab){
      tab=d.tab
      query=wrap.querySelector('[data-bf-search]').value=''
      controls();list();wrap.querySelector('[data-list]').scrollTop=0
      return
    }
    if(d.kind||d.tier){
      const key=d.kind?'use':'density',val=d.kind||d.tier
      filter(key,active[key]===val?'':val)
      wrap.querySelector(d.kind?'[data-kind="'+val+'"]':'[data-tier="'+val+'"]').focus({preventScroll:true})
      return
    }
    if(clearFilters!=null){
      active={};weights.clear();query=wrap.querySelector('[data-bf-search]').value=''
    }else if(remove)active[remove]=active[remove].filter(t=>t!==v)
    else if(pickFilter){
      const selected=active[pickFilter]??=[]
      if(selected.includes(v)){selected.splice(selected.indexOf(v),1);changed(pickFilter==='tags');return}
      if(pickFilter==='tags'?selected.length>=16:sources().length>=32){
        wrap.querySelector('[data-bf-status]').textContent='Remove a filter first.';return
      }
      if(pickFilter==='groups'&&active.collections){
        const pkg=row('groups',v)?.packageId
        active.collections=active.collections.filter(k=>k!==pkg)
      }else if(pickFilter==='collections'&&active.groups){
        active.groups=active.groups.filter(k=>row('groups',k)?.packageId!==v)
      }
      selected.push(v)
    }else return
    changed(clearFilters!=null||pickFilter==='tags'||remove==='tags')
  }
  title()
  return {value,weights:()=>active.groups?.length?undefined:weighted(),
    pattern:()=>active.housing==='row'||(!active.housing&&sources().length&&sources().every(id=>
      (row('groups',id)??row('collections',id))?.housing==='row'))?'rows':'auto',
    groupWeights:()=>active.groups?.length?weighted():undefined,
    automatic(name){autoName=name??'';title()},
    set(filters,w,g){edited=false;autoName='';weights=new Map(Object.entries(g??w??{}));active=structuredClone(filters??{});title();if(host.open)render()},
    reload(){catalog=null;countKey='';counts=null;if(host.open)load()}}
}

export function facetLabel(f){
  if(!f)return ''
  const access=({Front:'Front',FrontAndBack:'Front & rear',LeftCorner:'Left corner',RightCorner:'Right corner',
    LeftAndRightCorner:'Both corners',LeftAndBackCorner:'Left & rear corner',RightAndBackCorner:'Right & rear corner',
    All:'All sides',OnRoad:'On road',OnRoadArea:'Road area'})[f.access]??(f.position!=='unknown'?f.position:'')
  const use=f.rowUse==='mixed'?'Mixed use':f.rowUse?f.rowUse[0].toUpperCase()+f.rowUse.slice(1):''
  const density=f.density&&f.density!=='unknown'?f.density+' density'+(f.densitySource==='single home'?' (est.)':''):''
  return [f.rowEligible===false?'Manual only':'',use+(f.zoneHint?' (zone hint)':''),housing[f.housing],density,access,
    f.level?'Level '+f.level+(f.levelSource==='name'?' (name)':''):'',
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
