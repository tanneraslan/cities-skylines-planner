// Narrow, read-only recognizer for building metadata in local CS II packages.
// No archive extraction, SDK, downloaded images, DLL loading or game writes.
import { open } from 'node:fs/promises';
import { crc32, inflateRawSync } from 'node:zlib';
import { createHash } from 'node:crypto';

const MAX_DIRECTORY = 16 * 1024 * 1024;
const MAX_COMPRESSED_PREFAB = 2 * 1024 * 1024;
const SAMPLE = 2048;
const MAX_ENTRIES = 18000;
const MAX_PREFAB_READ = 32 * 1024 * 1024;
const clean = s => s?.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 180);
const binaryTag = s => Buffer.from(s, 'utf16le');

// A prefab file may contain Game's text notation (which permits non-JSON
// scalar literals) or tagged binary strings. Only inspect root fields.
function readHeader(head, tail) {
  let name, type, width, depth, encoding;
  if (head[0] === 2 && head[6] === 1 && head.length >= 11) {
    const chars = head.readUInt32LE(7);
    if (!chars || chars > 180) return null;
    const end = 11 + chars * 2;
    type = head.toString('utf16le', 11, end).split(',')[0];
    const key = head.indexOf(binaryTag('name'), end);
    if (key < end || key > end + 40 || key + 13 > head.length || head[key + 8] !== 1) return null;
    const count = head.readUInt32LE(key + 9);
    if (count < 1 || count > 180 || key + 13 + count * 2 > head.length) return null;
    name = head.toString('utf16le', key + 13, key + 13 + count * 2);
    const number = label => {
      const marker = binaryTag(label);
      const at = tail.lastIndexOf(marker);
      if (at < 6 || tail[at - 6] !== 0x17 || tail[at - 5] !== 1 ||
          tail.readUInt32LE(at - 4) !== label.length || at + marker.length + 4 > tail.length) return null;
      return tail.readInt32LE(at + marker.length);
    };
    width = number('m_LotWidth');
    depth = number('m_LotDepth');
    encoding = 'binary';
  } else {
    const json = head.toString('utf8').trimStart().split(/"components"\s*:/)[0];
    if (!json.startsWith('{')) return null;
    type = /"\$type"\s*:\s*"(?:\d+\|)?([^,"]+)/.exec(json)?.[1];
    const token = /"name"\s*:\s*("(?:[^"\\]|\\.)*")/.exec(json)?.[1];
    if (!token) return null;
    try { name = JSON.parse(token); } catch { return null; }
    const fields = tail.toString('utf8');
    width = Number(/"m_LotWidth"\s*:\s*(\d+)\s*[,}]/.exec(fields)?.[1]);
    depth = Number(/"m_LotDepth"\s*:\s*(\d+)\s*[,}]/.exec(fields)?.[1]);
    encoding = 'text';
  }
  if (!/^Game\.Prefabs\.[A-Za-z0-9_]+Prefab$/.test(type) || !clean(name)) return null;
  if(clean(name)!==name) return null;
  if(type!=='Game.Prefabs.BuildingPrefab')
    return {type:type.slice('Game.Prefabs.'.length),name};
  const lotCells = [width, depth].every(n => Number.isInteger(n) && n > 0 && n < 1024)
    ? {width, depth} : null;
  return {type: 'BuildingPrefab', name: clean(name), lotCells, encoding};
}
export function readBuildingHeader(head,tail) {
  const asset=readHeader(head,tail);
  return asset?.type==='BuildingPrefab'?asset:null;
}

async function read(file, offset, length) {
  if (offset < 0 || length < 0 || length > MAX_DIRECTORY) throw Error('Bad archive bounds');
  const b = Buffer.alloc(length);
  for (let n=0; n<length;) {
    const {bytesRead}=await file.read(b,n,length-n,offset+n);
    if (!bytesRead) throw Error('Short read');
    n+=bytesRead;
  }
  return b;
}

// Use central-directory offsets to read only a small prefix and suffix of a
// stored prefab. A single region pack can include gigabytes of textures.
export async function buildingAssets(filename, id, archiveName, collectIdentities=false) {
  const f = await open(filename, 'r');
  try {
    const before=await f.stat();
    if (!before.isFile()) throw Error('Unexpected archive type');
    const size=before.size;
    const end = await read(f, Math.max(0, size - 65557), Math.min(size, 65557));
    let e = end.length - 22;
    while (e >= 0 && (end.readUInt32LE(e) !== 0x06054b50 || e + 22 + end.readUInt16LE(e + 20) !== end.length)) e--;
    if (e < 0 || end.readUInt32LE(e + 4) !== 0) throw Error('Invalid ZIP or multi-disk archive');
    let count = end.readUInt16LE(e + 10);
    let dirSize = end.readUInt32LE(e + 12);
    let offset = end.readUInt32LE(e + 16);
    if (offset === 0xffffffff || count === 65535 || dirSize === 0xffffffff) {
      if (e < 20 || end.readUInt32LE(e - 20) !== 0x07064b50) throw Error('Missing ZIP64 locator');
      const ext = await read(f, Number(end.readBigUInt64LE(e - 12)), 56);
      if (ext.readUInt32LE(0) !== 0x06064b50 || ext.readBigUInt64LE(16) !== 0n) throw Error('Invalid ZIP64');
      count = Number(ext.readBigUInt64LE(32));
      dirSize = Number(ext.readBigUInt64LE(40));
      offset = Number(ext.readBigUInt64LE(48));
    }
    if (count > MAX_ENTRIES || offset + dirSize > size) throw Error('Directory limit');
    const dir = await read(f,offset,dirSize);
    const assets = [], entries = [], identities=[];
    let consumed = 0, limited = false;
    for (let i = 0, pos = 0; i < count; i++) {
      if (dir.readUInt32LE(pos) !== 0x02014b50) throw Error('Invalid directory');
      const start = pos + 46, nameEnd = start + dir.readUInt16LE(pos + 28);
      const extraEnd = nameEnd + dir.readUInt16LE(pos + 30);
      const next = extraEnd + dir.readUInt16LE(pos + 32);
      if (next > dir.length) throw Error('Invalid directory bounds');
      const name = dir.toString('utf8', start, nameEnd);
      if (/\.(SaveGameMetadata|SaveGameData|MapMetadata)$/i.test(name)) return {assets:[], limited:false};
      if (/\.Prefab$/i.test(name)) {
        let local = dir.readUInt32LE(pos + 42);
        const bytes = dir.readUInt32LE(pos + 20), plain = dir.readUInt32LE(pos + 24);
        const method = dir.readUInt16LE(pos + 10);
        if (local === 0xffffffff) {
          for (let k=nameEnd; k + 4 <= extraEnd;) {
            const id = dir.readUInt16LE(k), len = dir.readUInt16LE(k+2);
            if (id === 1 && len >= 8 && k + 4 + len <= extraEnd) {
              const at = k+4 + (plain===0xffffffff?8:0) + (bytes===0xffffffff?8:0);
              if (at + 8 <= k + 4 + len) local = Number(dir.readBigUInt64LE(at));
              break;
            }
            k += len+4;
          }
        }
        if (dir.readUInt16LE(pos + 8) & 1 || ![0,8].includes(method) || local >= offset ||
            (method===0 && bytes!==plain) || (method===8 && Math.max(bytes,plain) > MAX_COMPRESSED_PREFAB)) limited=true;
        else entries.push({name,local,bytes,plain,method,key:dir.subarray(start,nameEnd),crc:dir.readUInt32LE(pos+16)});
      }
      pos=next;
    }
    const seen=new Set();
    for (const {name,local,bytes,plain,method,key,crc} of entries) {
      if(seen.has(name)) throw Error('Duplicate prefab');
      seen.add(name);
      consumed += key.length + (method === 0 ? Math.min(2*SAMPLE,bytes) : Math.max(plain,bytes));
      if (consumed > MAX_PREFAB_READ) { limited=true; break; }
      const h=await read(f,local,30+key.length);
      if (h.readUInt32LE(0)!==0x04034b50 || h.readUInt16LE(8)!==method || h.readUInt16LE(6)&1 ||
          h.readUInt16LE(26)!==key.length || !h.subarray(30).equals(key)) throw Error('Invalid entry');
      const data=local+30+h.readUInt16LE(26)+h.readUInt16LE(28);
      if(data+bytes > offset) throw Error('Invalid payload bounds');
      let head,tail;
      if(method===0 && bytes>2*SAMPLE) {
        head=await read(f,data,Math.min(bytes,SAMPLE));
        tail=bytes <= SAMPLE ? head : await read(f,data+bytes-SAMPLE,SAMPLE);
      } else {
        const raw=await read(f,data,bytes);
        const b=method===0 ? raw : inflateRawSync(raw,{maxOutputLength:Math.max(1,plain)});
        if (b.length!==plain || crc32(b)!==crc) throw Error('Size or CRC mismatch');
        head=b.subarray(0,SAMPLE);tail=b.subarray(-SAMPLE);
      }
      const asset=readHeader(head,tail);
      if (asset?.type==='BuildingPrefab') {
        const key=createHash('sha256').update(JSON.stringify([id,archiveName,name])).digest('hex').slice(0,24);
        assets.push({id:id+':'+key,...asset,placementVerified:false});
      } else if (collectIdentities && asset) identities.push(asset);
    }
    const after=await f.stat();
    if(before.size!==after.size || before.mtimeMs!==after.mtimeMs) throw Error('Archive changed during read');
    return {assets,limited,...(collectIdentities?{identities}:{})};
  } finally { await f.close(); }
}
