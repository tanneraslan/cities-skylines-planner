import { crc32 } from 'node:zlib';

// Package covers are untrusted, sometimes JPEG despite the .png filename.
// Never pass SVG/HTML or metadata along as previews. Keep decoding in the
// browser and cap both transfer size and declared dimensions.
const dimensions = (w,h) => w>0 && h>0 && w<=4096 && h<=4096 && w*h<=8_388_608;

function png(b) {
  const chunks = [b.subarray(0,8)];
  let data=false;
  for (let at=8, n=0; at+12<=b.length && n<4096; n++) {
    const len=b.readUInt32BE(at), end=at+12+len;
    if (end>b.length || crc32(b.subarray(at+4,end-4))!==b.readUInt32BE(end-4)) return null;
    const kind=b.toString('latin1',at+4,at+8);
    if ((n===0)!==(kind==='IHDR')) return null;
    if (kind==='IHDR' && (len!==13 || !dimensions(b.readUInt32BE(at+8),b.readUInt32BE(at+12)))) return null;
    if (kind==='IDAT') data=true;
    if (['IHDR','IDAT','PLTE','tRNS','IEND'].includes(kind)) chunks.push(b.subarray(at,end));
    else if (!/^[a-z][a-zA-Z]{3}$/.test(kind)) return null;
    if (kind==='IEND') return !len && data && end===b.length ? {bytes:Buffer.concat(chunks),mimeType:'image/png'} : null;
    at=end;
  }
  return null;
}

function jpeg(b) {
  const chunks=[b.subarray(0,2)];
  let frame=false, scan=false;
  for (let at=2, n=0; at+1<b.length && n<4096; n++) {
    if (b[at]!==255) return null;
    while (b[at+1]===255) at++;
    const marker=b[at+1];
    if (marker===0xd9) {
      if (!scan || at+2!==b.length) return null;
      chunks.push(b.subarray(at));
      return {bytes:Buffer.concat(chunks),mimeType:'image/jpeg'};
    }
    if (at+4>b.length) return null;
    const len=b.readUInt16BE(at+2), end=at+2+len;
    if (len<2 || end>b.length) return null;
    if (marker===0xc0 || marker===0xc2) {
      if (frame || len<11 || !dimensions(b.readUInt16BE(at+5),b.readUInt16BE(at+7))) return null;
      frame=true;
    } else if ((marker>=0xe0 && marker<=0xef) || marker===0xfe) {
      at=end; // Drop EXIF, comments and other application-specific bytes.
      continue;
    } else if (![0xc4,0xda,0xdb,0xdd].includes(marker)) return null;
    chunks.push(b.subarray(at,end));
    at=end;
    if (marker!==0xda) continue;
    if (!frame || len<8) return null;
    scan=true;
    while (at+1<b.length) {
      if (b[at]!==255) { at++; continue; }
      if (b[at+1]===0 || (b[at+1]>=0xd0 && b[at+1]<=0xd7)) { at+=2; continue; }
      break;
    }
    if (at===end) return null;
    chunks.push(b.subarray(end,at));
  }
  return null;
}

export function rasterPreview(bytes) {
  if (bytes.length>4*1024**2 || bytes.length<16) return null;
  if (bytes.readUInt16BE(0)===0xffd8) return jpeg(bytes);
  return bytes.toString('hex',0,8)==='89504e470d0a1a0a' ? png(bytes) : null;
}
