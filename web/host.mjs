// Browser platform services. Desktop shells can run this same UI at the loopback origin.
export async function api(path,body){
  const r=await fetch('/api/'+path,{headers:{'X-Planner':'1','Content-Type':'application/json'},
    ...(body===undefined?{}:{method:'POST',body:JSON.stringify(body)})})
  if(!r.ok)throw Error((await r.json()).error)
  const type=r.headers.get('Content-Type')||''
  if(type.includes('json'))return r.json()
  if(type.startsWith('image/')){
    if(path.startsWith('building-preview?')&&r.headers.get('X-Planner-Preview')==='study')
      return {source:'study',image:await r.blob()}
    return r.blob()
  }
  return r.arrayBuffer()
}
export function saveFile(name,blob){
  const link=document.createElement('a')
  link.download=name
  link.href=URL.createObjectURL(blob)
  try{document.body.append(link);link.click()}
  finally{link.remove();setTimeout(()=>URL.revokeObjectURL(link.href),60000)}
}
export function saveJson(name,doc){
  saveFile(name,new Blob([JSON.stringify(doc)],{type:'application/json'}))
}
export function copyText(value){return navigator.clipboard.writeText(value)}
export const createImageURL=blob=>URL.createObjectURL(blob)
export const releaseImageURL=url=>URL.revokeObjectURL(url)
// User-saved presets need to report failed writes, unlike view restoration.
export const readLocalText=key=>localStorage.getItem(key)
export const saveLocalText=(key,value)=>localStorage.setItem(key,value)
export function showImage(img,blob){
  const url=URL.createObjectURL(blob)
  img.onload=img.onerror=()=>URL.revokeObjectURL(url)
  img.src=url
}

export function rememberView(key,value){
  try{localStorage.setItem(key,JSON.stringify(value))}catch{/* Session-only view if storage is unavailable. */}
}
export function savedView(key){
  try{
    const value=JSON.parse(localStorage.getItem(key))
    const {cam,layers,opacity}=value
    if(![cam.x,cam.y,cam.z,opacity].every(Number.isFinite)||cam.z<=0||opacity<0||opacity>1)return null
    return {cam:{x:cam.x,y:cam.y,z:cam.z},opacity,
      layers:Object.fromEntries(Object.entries(layers).filter(([k,v])=>/^[a-z][a-z0-9_]*$/i.test(k)&&typeof v==='boolean'))}
  }catch{return null}
}
