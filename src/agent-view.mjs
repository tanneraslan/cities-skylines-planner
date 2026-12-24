import { z } from 'zod'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { crc32, deflateSync } from 'node:zlib'
import { readFileSync,writeFileSync,renameSync,statSync } from 'node:fs'
import {dataRoot} from './base.mjs'

// The companion and stdio server may be different processes. Keep this
// explicit handoff separate from undo history, exports and profile backups.
const path=join(dataRoot,'agent-view.json')
const version=z.object({snapshot:z.string().max(160),revision:z.number().int().nonnegative()})
const size=z.number().int().min(1).max(1280)
const coordinate=z.number().finite().min(-1e7).max(1e7)
const view=version.extend({
  width:size,height:size,bbox:z.tuple([coordinate,coordinate,coordinate,coordinate]),
  selection:z.string().max(128).nullable(),question:z.string().trim().max(1200),
  layers:z.array(z.string().regex(/^[a-zA-Z_0-9]{1,64}$/)).max(120),
  focus:z.union([
    z.object({kind:z.enum(['transit','segment','place']),id:z.string().max(128)}),
    z.object({kind:z.literal('railTrace'),fromId:z.string().regex(/^base-\d{1,12}$/),toId:z.string().regex(/^base-\d{1,12}$/)})
  ]).optional(),
  importedRoutes:z.boolean(),comparison:z.boolean()
})
const stored=view.extend({city:z.string(),demo:z.boolean(),created:z.string(),id:z.string().uuid(),png:z.string().max(9000000)})
const incoming=view.extend({rgba:z.string().max(8800000)})
const word=n=>{const b=Buffer.alloc(4);b.writeUInt32BE(n);return b}
function chunk(name,data){
  const bytes=Buffer.concat([Buffer.from(name),data])
  return Buffer.concat([word(data.length),bytes,word(crc32(bytes))])
}
// Encode only pixels, without accepting image metadata, filenames or compressed input.
function png(width,height,rgba){
  const raw=Buffer.from(rgba,'base64')
  if(raw.length!==width*height*4)throw Error('The map preview is incomplete. Try sharing again.')
  const stride=width*4,rows=Buffer.alloc((stride+1)*height)
  for(let i=0;i<height;i++)raw.copy(rows,1+i*(stride+1),i*stride,(i+1)*stride)
  const header=Buffer.concat([word(width),word(height),Buffer.from([8,6,0,0,0])])
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),
    chunk('IDAT',deflateSync(rows,{level:3})),chunk('IEND',Buffer.alloc(0))]).toString('base64')
}
function owner(m){return {city:m.cityName,demo:!!m.demo}}
function replace(data){
  const temp=path+'.'+randomUUID()+'.tmp'
  writeFileSync(temp,JSON.stringify(data),{flag:'wx',mode:0o600})
  renameSync(temp,path)
}
export function getView(m,p,withImage=false){
  let record
  try{
    if(statSync(path).size>10000000)return null
    record=JSON.parse(readFileSync(path,'utf8'))
  }catch(e){if(e.code==='ENOENT')return null;throw e}
  if(!record||record.city!==m.cityName||record.demo!==!!m.demo)return null
  const {png,...meta}=stored.parse(record)
  const selected=meta.selection?p.features.find(f=>f.id===meta.selection):null
  const stale=meta.snapshot!==m.id||meta.revision!==p.revision
  return {...meta,stale,selectionName:selected?.name??null,selectionMissing:!!meta.selection&&!selected,
    ...(withImage?{png}:{})}
}
export function setView(m,p,body){
  if(body?.clear===true){
    if(!body.id||getView(m,p)?.id!==body.id)throw Error('The shared view changed. Reopen the panel to clear it.')
    replace(null)
    return {shared:null}
  }
  const {rgba,...data}=incoming.parse(body)
  if(data.snapshot!==m.id||data.revision!==p.revision)throw Error('Map changed. Close this preview and capture the latest view.')
  const [x,y,r,b]=data.bbox
  if(r<=x||b<=y)throw Error('Invalid view bounds.')
  if(data.selection&&!p.features.some(f=>f.id===data.selection))throw Error('The selected plan no longer exists.')
  replace({...data,...owner(m),id:randomUUID(),created:new Date().toISOString(),png:png(data.width,data.height,rgba)})
  return {shared:getView(m,p)}
}
