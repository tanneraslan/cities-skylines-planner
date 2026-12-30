import { crc32, deflateSync } from 'node:zlib'

const word=n=>{const b=Buffer.alloc(4);b.writeUInt32BE(n);return b}
function chunk(name,data){
  const bytes=Buffer.concat([Buffer.from(name),data])
  return Buffer.concat([word(data.length),bytes,word(crc32(bytes))])
}
// Encode only pixels, without accepting image metadata, filenames or compressed input.
export function png(width,height,rgba){
  const raw=Buffer.from(rgba,'base64')
  if(raw.length!==width*height*4)throw Error('The map preview is incomplete. Try sharing again.')
  const stride=width*4,rows=Buffer.alloc((stride+1)*height)
  for(let i=0;i<height;i++)raw.copy(rows,1+i*(stride+1),i*stride,(i+1)*stride)
  const header=Buffer.concat([word(width),word(height),Buffer.from([8,6,0,0,0])])
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),
    chunk('IDAT',deflateSync(rows,{level:3})),chunk('IEND',Buffer.alloc(0))]).toString('base64')
}
