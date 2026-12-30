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
    entry.pending=Promise.resolve().then(()=>cache.get(key)===entry?load():null).then(blob=>{
      if(cache.get(key)!==entry)return null
      if(blob instanceof Blob&&['image/png','image/jpeg'].includes(blob.type)){
        entry.url=createImageURL(blob)
        return entry.url
      }
      return blob?.source==='cover'?'cover':null
    }).catch(()=>{if(cache.get(key)===entry)cache.delete(key);return null})
    return entry.pending
  }
  async function resolve(ref){
    const current=generation
    const pair=new URLSearchParams({id:ref.packageId,version:ref.version}).toString()
    if(ref.packIcon){
      const url=await get('pack:'+pair,()=>request('pack-icon?'+pair))
      if(current!==generation)return null
      if(url&&url!=='cover')return {url,label:'Pack image'}
      if(!ref.assetId)return null
    }
    const key=pair+'&assetId='+encodeURIComponent(ref.assetId)
    const result=await get(key,()=>request('building-preview?'+key))
    if(current!==generation||!result)return null
    if(result!=='cover')return {url:result,label:ref.packageId==='cs2:game'?'3D study':'Building preview'}
    const url=await get(pair,()=>request('cover?'+pair))
    return current===generation&&url&&url!=='cover'?{url,label:'Package cover'}:null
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
