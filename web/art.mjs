import {esc,icon,button} from './controls.mjs'
import {api,createImageURL,releaseImageURL} from './host.mjs'

// The server independently verifies each member before authorizing a cover.
// Only the fallback bytes (never the member decision) are shared within a package.
export function previewCache(request,limit=20){
  const cache=new Map()
  let generation=0
  function clear(){
    generation++
    for(const entry of cache.values())if(entry.url)releaseImageURL(entry.url)
    cache.clear()
  }
  function get(key,load){
    const hit=cache.get(key)
    if(hit){cache.delete(key);cache.set(key,hit);return hit.pending}
    const entry={}
    cache.set(key,entry)
    if(cache.size>limit){
      const [old,v]=cache.entries().next().value
      cache.delete(old)
      if(v.url)releaseImageURL(v.url)
    }
    entry.pending=Promise.resolve().then(()=>cache.get(key)===entry?load():null).then(result=>{
      if(cache.get(key)!==entry)return null
      const study=result?.source==='study'
      const blob=study?result.image:result
      if(blob instanceof Blob&&['image/png','image/jpeg'].includes(blob.type)){
        entry.url=createImageURL(blob)
        return {url:entry.url,study}
      }
      return result?.source==='cover'?'cover':null
    }).catch(()=>{if(cache.get(key)===entry)cache.delete(key);return null})
    return entry.pending
  }
  async function resolve(ref){
    const current=generation
    const pair=new URLSearchParams({id:ref.packageId,version:ref.version}).toString()
    if(ref.coverOnly){
      const cover=await get(pair,()=>request('cover?'+pair))
      return current===generation&&cover?.url?{url:cover.url,label:'Package cover'}:null
    }
    if(ref.packIcon){
      const pack=await get('pack:'+pair,()=>request('pack-icon?'+pair))
      if(current!==generation)return null
      if(pack?.url)return {url:pack.url,label:'Pack image'}
      if(!ref.assetId)return null
    }
    const key=pair+'&assetId='+encodeURIComponent(ref.assetId)
    const result=await get(key,()=>request('building-preview?'+key))
    if(current!==generation||!result)return null
    if(result!=='cover')return {url:result.url,label:result.study||ref.packageId==='cs2:game'?'3D study':'Building preview'}
    const cover=await get(pair,()=>request('cover?'+pair))
    return current===generation&&cover?.url?{url:cover.url,label:'Package cover'}:null
  }
  return {resolve,clear}
}

export const sharedArt=previewCache(api)
export const picture='<figure class="pinArt"><img hidden alt=""><figcaption>Preview unavailable</figcaption></figure>'

export async function renderArt(el,ref,cache=sharedArt){
  const token=el.request=Symbol()
  const image=el.querySelector('img'),caption=el.querySelector('figcaption')
  image.hidden=true
  el.classList.remove('unavailable')
  image.alt=''
  image.removeAttribute('src')
  caption.textContent='Loading preview…'
  const result=await cache.resolve(ref)
  if(el.request!==token||!el.isConnected)return
  function missing(){
    if(el.request!==token)return
    image.hidden=true
    el.classList.add('unavailable')
    caption.textContent='Preview unavailable'
  }
  if(!result)return missing()
  const probe=new Image()
  probe.src=result.url
  try{await probe.decode()}catch{return missing()}
  if(el.request!==token||!el.isConnected)return
  image.alt=result.label+' · '+(result.label==='Package cover'?ref.packageName:ref.assetName)
  image.src=result.url;image.hidden=false
  caption.textContent=result.label
}

// One visible card at a time. Skip cards scrolled past while reading a pack.
export function observeArt(container,refs,selector='figure.pinArt'){
  const pending=new Set(),nodes=container.querySelectorAll(selector)
  let busy=false,stopped=false
  async function drain(){
    if(busy)return
    busy=true
    try{
      while(!stopped&&pending.size){
        const el=pending.values().next().value
        pending.delete(el)
        observer.unobserve(el)
        if(el.isConnected)await renderArt(el,refs[el.dataset.index])
      }
    }finally{busy=false}
  }
  const observer=new IntersectionObserver(entries=>{
    if(stopped)return
    for(const e of entries){
      if(e.isIntersecting)pending.add(e.target)
      else pending.delete(e.target)
    }
    drain()
  },{rootMargin:'80px 0px'})
  nodes.forEach((el,i)=>{
    el.request=null
    const image=el.querySelector('img')
    image.hidden=true;image.removeAttribute('src');image.alt=''
    el.classList.remove('unavailable')
    el.dataset.index=i
    el.querySelector('figcaption').textContent='Loading preview…'
    observer.observe(el)
  })
  return ()=>{
    stopped=true;observer.disconnect();pending.clear()
    nodes.forEach(el=>{el.request=null})
  }
}

// A north-up silhouette, with a dot at the start. Limit the work for
// long imported paths when a sidebar contains hundreds of proposals.
export function silhouette(f){
  const points=f.points??[],curves=f.cubics??f.curves
  if(points.length<2&&!curves?.length)return icon(f.assetRef?'building-2':'map-pin')
  const exact=curves?.length&&curves.length<=48&&curves.every(c=>Array.isArray(c)&&c.length===4&&c.every(Array.isArray))
  const line=points.length>80?Array.from({length:80},(_,i)=>points[Math.round(i*(points.length-1)/79)]):points
  const path=exact?curves.flat():line
  if(path.length<2)return icon('route')
  const xs=path.map(q=>q[0]),ys=path.map(q=>q[1])
  const x=Math.min(...xs),y=Math.min(...ys),w=Math.max(...xs)-x,h=Math.max(...ys)-y
  const scale=Math.min(56/Math.max(w,1),38/Math.max(h,1))
  const xy=([u,v])=>[(34+(u-x-w/2)*scale).toFixed(1),(25+(v-y-h/2)*scale).toFixed(1)]
  const [a,b]=xy(path[0]),area=f.kind==='area'
  const d=exact?curves.map(c=>'M'+xy(c[0])+'C'+c.slice(1).map(xy).join(' ')).join(''):'M'+line.map(xy).join('L')
  return '<svg aria-hidden="true" viewBox="0 0 68 50" class="mini-plan">'+
    '<path d="'+d+(area?'Z':'')+'" fill="'+(area?'currentColor':'none')+'" fill-opacity=".22" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"/>'+
    (area?'':'<circle cx="'+a+'" cy="'+b+'" r="3" fill="white"/>')+'</svg>'
}

const kinds=[['','layers','All plans'],['asset','building-2','Buildings'],['road','route','Roads'],
  ['rail','train-track','Rail'],['area','vector-polygon','Areas'],['pin','map-pin','Landmarks'],
  ['transit','bus','Transit'],['sketch','pencil','Sketches']]
export function planList(root,s,items){
  s.closePlanArt?.()
  const kind=f=>f.assetRef?'asset':f.kind
  const available=kinds.filter(([key])=>!key||items.some(f=>kind(f)===key)||key===s.planKind)
  const tab=s.planKind||'',refs=[]
  root.innerHTML=(available.length>1?'<div class="kind-switch" role="group" aria-label="Filter by drawing type">'+
    available.map(([key,img,label])=>'<button type="button" data-kind-filter="'+key+'" title="'+label+'" aria-label="'+label+'" aria-pressed="'+(key===tab)+'">'+icon(img)+'</button>').join('')+'</div>':'')+
    ['review','draft','accepted'].map(status=>{
      const list=items.filter(f=>f.status===status&&(!tab||tab===kind(f))).reverse()
      return list.length?'<h3>'+status+' · '+list.length+'</h3>'+list.map(f=>{
        const art=f.assetRef&&!s.city.demo
        if(art)refs.push(f.assetRef)
        const caption=f.assetRef?.packageName||[f.landUse||f.kind,f.category?.replaceAll('_',' ')].filter(Boolean).join(' · ')
        const title=[f.name,f.group?.title,f.author].filter(Boolean).join(' · ')
        return '<button type="button" title="'+esc(title)+'" class="tile drawing '+status+(s.selection===f.id?' current':'')+
          '" data-action="select-'+esc(f.id)+'">'+(art?picture:'<span class="drawing-shape">'+silhouette(f)+'</span>')+
          '<span><b>'+esc((f.assetRef?.siteNumber?f.assetRef.siteNumber+' · ':'')+f.name)+'</b><small>'+esc(caption)+'</small></span></button>'
      }).join(''):''
    }).join('')
  if(!root.querySelector('.drawing'))root.insertAdjacentHTML('beforeend','<p>No matching plans. Try another type or search.</p>')
  for(const b of root.querySelectorAll('[data-kind-filter]'))b.onclick=()=>{
    s.planKind=b.dataset.kindFilter
    planList(root,s,items)
    root.querySelector('[aria-pressed=true]')?.focus({preventScroll:true})
  }
  s.closePlanArt=refs.length?observeArt(root,refs):null
}

// Each summary is a full-size image target. Keep candidate placement
// explicit and separate from opening a preview or editing its metadata.
export function assetTile({name,pack,notice,details,actions,lot}){
  const compact=name.replace(/^[A-Z]{2,5}\d*_(?=[A-Z][a-z])/,'').replace(/_(?:L\d+_)?\d+x\d+$/i,'')
    .replaceAll('_',' ').replace(/([a-z])([A-Z\d])/g,'$1 $2')
    .replace(/^(?:\w+-density Residential|Residential (?:Medium|Low|High)) Row /i,'Row home ')
    .replace(/^(Low|Medium|High)-density /i,'$1 ')
  const cells=lot?lot.width+'×'+lot.depth:''
  return '<article class="tile visual-asset"><details class="asset-inspect" name="asset-inspect">'+
    '<summary title="'+esc([name,pack].filter(Boolean).join(' · '))+'"><span class="thumb-slot"></span>'+
    '<b>'+esc(compact||name)+'</b><span class="pack-label">'+esc(pack||cells)+'</span>'+
    (notice?'<small class="asset-notice">'+esc(notice)+'</small>':'')+'</summary>'+
    '<div class="asset-facts">'+(compact!==name?'<b>'+esc(name)+'</b>':'')+details+'</div></details><div class="asset-tools">'+actions+'</div></article>'
}

export function browseArt(root,refs){
  const slots=root.querySelectorAll('.thumb-slot')
  for(const slot of slots)slot.innerHTML=picture
  const sources=[...slots].map((slot,i)=>refs[slot.dataset.sourceIndex??i])
  return observeArt(root,sources,'.thumb-slot figure')
}

// Only combine explicit level variants from the current page. Leave each
// original card, source index, preview and tag editor bound to its own asset.
const chosenLevels=new WeakMap()
export function groupLevels(root,refs,page){
  // Keep choices only while this particular page of results is in memory.
  if(!chosenLevels.has(page))chosenLevels.set(page,new Map())
  const choices=chosenLevels.get(page)
  const cards=[...root.querySelectorAll('.visual-asset')],groups=new Map()
  refs.forEach((a,index)=>{
    cards[index].querySelector('.thumb-slot').dataset.sourceIndex=index
    const family=a.assetName.replace(/_L(\d+)(?=_|$)/i,'_L#')
    if(family===a.assetName)return
    const key=JSON.stringify([a.packageId,a.version,family,a.lotCells,a.frontageOffsetM])
    if(!groups.has(key))groups.set(key,[])
    groups.get(key).push({index,level:Number(a.assetName.match(/_L(\d+)(?=_|$)/i)[1])})
  })
  for(const variants of groups.values()){
    if(variants.length<2||new Set(variants.map(v=>v.level)).size!==variants.length)continue
    const first=variants[0].index
    const sorted=variants.slice().sort((a,b)=>a.level-b.level)
    for(const {index} of variants){
      const el=cards[index]
      el.hidden=index!==(choices.get(first)??first)
      const level=document.createElement('select')
      level.setAttribute('aria-label','Building level for '+el.querySelector('b').textContent)
      for(const v of sorted)level.add(new Option('L'+v.level,String(v.index)))
      level.value=String(index)
      level.onchange=()=>{
        const next=cards[Number(level.value)]
        choices.set(first,Number(level.value))
        level.value=String(index)
        const open=el.querySelector('.asset-inspect').open
        el.hidden=true
        next.hidden=false
        next.querySelector('.asset-inspect').open=open
        next.querySelector('.asset-tools select').focus({preventScroll:true})
      }
      el.querySelector('.asset-tools').prepend(level)
    }
    // Keep the selected variant in the first card's grid position.
    for(const {index} of variants.slice(1).reverse())cards[first].after(cards[index])
  }
}

export function projectPreviews(contents,s){
  const rows=contents.querySelectorAll('.sj-pick[data-action^="studio:item:"]')
  if(!rows.length)return
  const features=new Map(s.plan.features.map(f=>[f.id,f])),refs=[]
  for(const row of rows){
    const feature=features.get(row.dataset.action.slice('studio:item:'.length))
    const glyph=row.querySelector(':scope > img')
    if(!feature||!glyph)continue
    if(feature.assetRef&&!s.city.demo){
      refs.push(feature.assetRef)
      glyph.outerHTML=picture
    }else if(feature.points?.length>1||feature.cubics?.length)glyph.outerHTML=silhouette(feature)
  }
  if(refs.length)s.closePlanArt=observeArt(contents,refs,'.sj-pick figure.pinArt')
}

export function pinAction(action,name){
  return button(action,'map-pin','Pin','outline','Mark '+name+' on map')
}
