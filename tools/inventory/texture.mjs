import {decodeBC7} from '@bis-toolkit/bcn'
import {zstdDecompressSync} from 'node:zlib'

// The final page of square BC7 VT v1 is the complete 512 mip with an
// eight-pixel border, followed by its smaller mips. Never stream the 4K atlas.
const indices=new Map()
export async function textureIndex(entries,slice,game=false){
  const vt=entries.filter(e=>e.name.endsWith('.VTTexture')&&e.method===0)
  const byKey=new Map()
  if(vt.length>(game?4096:512))return byKey
  let i=0
  async function next(){
    while(i<vt.length){
      const e=vt[i++]
      if(e.plain<1440)continue
      const h=await slice(e,0,38)
      if(h.readUInt16LE(0)!==1||h[2]!==255||h[30]!==108)continue
      const key=h.toString('hex',3,19)
      byKey.set(key,byKey.has(key)?null:{...e,key:Buffer.from(e.key??[])})
    }
  }
  await Promise.all(Array.from({length:Math.min(6,vt.length)},next))
  return byKey
}
export async function textureReader(entries,slice,stamp,detail){
  let job=stamp&&indices.get(stamp)
  if(!job){
    job=textureIndex(entries,slice)
    if(stamp){
      while(indices.size>=12)indices.delete(indices.keys().next().value)
      indices.set(stamp,job)
      job.catch(()=>indices.delete(stamp))
    }
  }
  return textureLookup(await job,slice,detail)
}
export function textureKey(surface){
  const tag=Buffer.from('_BaseColorMap\xff','latin1')
  const k=surface.indexOf(tag)
  if(k<0||surface.lastIndexOf(tag)!==k||k+tag.length+16>surface.length)return null
  return surface.toString('hex',k+tag.length,k+tag.length+16)
}
export function textureLookup(byKey,slice,detail){
  const cache=new Map()
  return async surface=>{
    const key=textureKey(surface),e=byKey.get(key)
    if(!e)return null
    if(!cache.has(key)&&cache.size<2)cache.set(key,readTile(e,slice,detail))
    return cache.get(key)??null
  }
}
export async function readTile(e,slice,detail){
  const header=await slice(e,0,1434)
  const count=header.readUInt32LE(1430)
  const width=header.readUInt16LE(23)
  if(width!==header.readUInt16LE(25)||![512,1024,2048,4096,8192].includes(width)||
    count!==(4*(width/512)**2-1)/3)return null
  const start=1434+count*4
  const ends=await slice(e,1434,4*count)
  const offset=start+(count===1?0:ends.readUInt32LE(4*count-8))
  const end=start+ends.readUInt32LE(4*count-4)
  if(end!==e.plain||end-offset<16||end-offset>512*1024)return null
  const frame=await slice(e,offset,end-offset)
  if(frame.readUInt32LE(0)!==2147483647||frame.readUInt32LE(4)!==348480||frame.readUInt32LE(8)!==frame.length-12)return null
  const blocks=zstdDecompressSync(frame.subarray(12),{maxOutputLength:348480})
  if(blocks.length!==348480)return null
  if(detail==='area'){
    // The tail is the 264² mip (256² plus a 4 px border on every side).
    // Decode this directly, then average groups of four for a 128² atlas.
    const rgba=decodeBC7(new DataView(blocks.buffer,blocks.byteOffset+528*528,264*264),264,264)
    const small=new Uint8Array(128*128*4)
    let dest=0
    for(let y=4;y<260;y+=2)for(let x=4;x<260;x+=2){
      const p=(y*264+x)*4
      for(let k=p;k<p+4;k++)small[dest++]=(rgba[k]+rgba[k+4]+rgba[k+1056]+rgba[k+1060]+2)>>2
    }
    return small
  }
  const rgba=decodeBC7(new DataView(blocks.buffer,blocks.byteOffset,blocks.length),528,528)
  const tile=new Uint8Array(512*512*4)
  for(let y=0;y<512;y++){
    const index=((y+8)*528+8)*4
    tile.set(rgba.subarray(index,index+2048),y*2048)
  }
  return tile
}
