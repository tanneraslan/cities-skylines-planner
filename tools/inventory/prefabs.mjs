// Narrow, read-only recognizer for building metadata in local CS II packages.
// No archive extraction, SDK, downloaded images, DLL loading or game writes.
import { open } from 'node:fs/promises';
import { crc32, inflateRawSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { rasterPreview } from './preview.mjs';

const MAX_DIRECTORY = 16 * 1024 * 1024;
const MAX_COMPRESSED_PREFAB = 2 * 1024 * 1024;
const SAMPLE = 2048;
const MAX_ENTRIES = 18000;
const MAX_PREFAB_READ = 32 * 1024 * 1024;
const clean = s => s?.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 180);
const binaryTag = s => Buffer.from(s, 'utf16le');

// Determine the actual zone the prefab links to. Residential zones with
// retail in their ZoneProperties are mixed, even with "Low" in the asset ID.
function zoneUse(b,name){
  let area,office,shops=false
  if(b[0]===2){
    const field=(key,kind)=>{
      const bytes=binaryTag(key)
      const k=b.lastIndexOf(bytes)
      if(k<6||b[k-6]!==kind||b[k-5]!==1||b.readUInt32LE(k-4)!==key.length)return
      return b[k+bytes.length]
    }
    area=field('m_AreaType',0x1d)
    office=field('m_Office',0x2b)
  }else{
    const s=b.toString('utf8')
    area=Number(s.match(/"m_AreaType"\s*:\s*(\d+)/)?.[1])
    office=/"m_Office"\s*:\s*true/.test(s)
    shops=/"m_AllowedSold"\s*:\s*\{[^}]*"\$rlength"\s*:\s*[1-9]/.test(s)
  }
  if(area===1)return shops||/\bmixed\b/i.test(name)?'mixed':'residential'
  if(area===2)return 'commercial'
  if(area===3)return office?'office':'industrial'
}
// BuildingAccessType on Game.Prefabs.BuildingPrefab. Ignore future values
// rather than treating an unknown access requirement as front-only.
export const accessNames=['Front','LeftCorner','RightCorner','LeftAndRightCorner','LeftAndBackCorner',
  'RightAndBackCorner','FrontAndBack','All','OnRoad','OnRoadArea'];

// Inspect only the same bounded header we already read. An unknown component
// list must never turn a facility into a row candidate by default.
function buildingRole(head,encoding){
  const binary=encoding==='binary'
  const data=binary?head.toString('latin1').replace(/\0/g,''):head.toString('utf8')
  if(/Game\.Prefabs\.(?:CityServiceBuilding|ServiceObject|ServiceCoverage|ServiceUpgrade|BuildingExtension|TransportStation|PoliceStation|FireStation|School|PowerPlant|Hospital|ParkingFacility|WaterPumpingStation|SewageOutlet),/.test(data))
    return {role:'service'}
  if(data.includes('Game.Prefabs.SignatureBuilding,'))return {role:'signature'}
  const component=name=>{
    const ix=data.indexOf('Game.Prefabs.'+name+',')
    if(ix<0)return ''
    const text=data.slice(ix+13,ix+900).split(/Game\.Prefabs\./)[0]
    return (binary?/active\x01/:/"active"\s*:\s*true/).test(text.slice(0,175))?text:''
  }
  const spawn=component('SpawnableBuilding')
  const zoneId=spawn.match(/m_ZoneType.{0,36}?CID:([a-f0-9]{32})/is)?.[1]?.toLowerCase()
  const zoneGuid=spawn.match(/m_ZoneType.{0,36}?UnityGUID:([a-f0-9]{32})/is)?.[1]?.toLowerCase()
  const props=component('BuildingProperties')
  const homes=Number(props.match(/"m_ResidentialProperties"\s*:\s*(\d+)/)?.[1])>0
  const shops=/"m_AllowedSold"\s*:\s*\{[^}]*"\$rlength"\s*:\s*[1-9]/.test(props)
  if(!spawn&&!homes&&!shops)return {}
  return {role:spawn?'spawnable':'property',...(zoneId?{zoneId}:{}),...(zoneGuid?{zoneGuid}:{}),
    ...(homes||shops?{propertyUse:homes&&shops?'mixed':homes?'residential':'commercial'}:{})}
}

// A prefab file may contain Game's text notation (which permits non-JSON
// scalar literals) or tagged binary strings. Only inspect root fields.
function readHeader(head, tail) {
  let name, type, width, depth, encoding, access;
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
    const marker=binaryTag('m_AccessType'),at=tail.lastIndexOf(marker),value=at+marker.length;
    if(at>=6&&tail[at-6]===0x1d&&tail[at-5]===1&&tail.readUInt32LE(at-4)===marker.length/2&&
       tail.lastIndexOf(binaryTag('m_LotWidth'))===value+14&&tail.readUInt32LE(value+4)===0)
      access=accessNames[tail.readUInt32LE(value)];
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
    const code=/"m_AccessType"\s*:\s*(\d+)\s*,\s*"m_LotWidth"\s*:\s*\d+\s*,\s*"m_LotDepth"\s*:\s*\d+\s*}\s*$/.exec(fields)?.[1];
    access=accessNames[Number(code)];
    encoding = 'text';
  }
  if (!/^Game\.Prefabs\.[A-Za-z0-9_]+Prefab$/.test(type) || !clean(name)) return null;
  if(clean(name)!==name) return null;
  if(type!=='Game.Prefabs.BuildingPrefab')
    return {type:type.slice('Game.Prefabs.'.length),name};
  const lotCells = [width, depth].every(n => Number.isInteger(n) && n > 0 && n < 1024)
    ? {width, depth} : null;
  return {type: 'BuildingPrefab', name: clean(name), lotCells, encoding, ...(access?{access}:{}),...buildingRole(head,encoding)};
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
const memberId=(id,archive,name)=>id+':'+createHash('sha256').update(JSON.stringify([id,archive,name])).digest('hex').slice(0,24)

// Only exact member identities may resolve artwork. The image reference is
// the active UI component's content ID, not an inference from its filename.
// Regional collections can contain hundreds of icons. Read their tiny ID
// links once, in bounded batches. Cache only numeric indices into a verified
// directory, never file handles, buffers or the images themselves.
const iconTables=new Map()
async function iconIndex(entries,load,stamp){
  if(iconTables.has(stamp))return iconTables.get(stamp)
  const links=[]
  for(let i=0;i<entries.length;i++){
    const e=entries[i]
    if(e.plain===32&&/\.(png|jpe?g)\.cid$/i.test(e.name))links.push(i)
  }
  if(links.length>2048)return null
  const table=new Map()
  for(let i=0;i<links.length;i+=8){
    const batch=links.slice(i,i+8)
    const ids=await Promise.all(batch.map(async j=>(await load(entries[j],128)).toString('utf8').toLowerCase()))
    ids.forEach((cid,k)=>{
      if(/^[a-f0-9]{32}$/.test(cid))table.set(cid,table.has(cid)?null:batch[k])
    })
  }
  if(iconTables.size>=12)iconTables.delete(iconTables.keys().next().value)
  iconTables.set(stamp,table)
  return table
}
async function linkedImage(entries,load,stamp,cid){
  const index=(await iconIndex(entries,load,stamp))?.get(cid.toLowerCase())
  if(index==null)return null
  const match=entries[index].name.slice(0,-4)
  const pictures=entries.filter(e=>e.name===match)
  return pictures.length===1?rasterPreview(await load(pictures[0],4*1024**2)):null
}
async function iconFor(entries,load,id,archive,assetId,stamp){
  const matches=entries.filter(e=>/\.Prefab$/i.test(e.name)&&memberId(id,archive,e.name)===assetId)
  if(matches.length!==1)return null
  const raw=await load(matches[0],MAX_COMPRESSED_PREFAB)
  const building=readBuildingHeader(raw.subarray(0,SAMPLE),raw.subarray(-SAMPLE))
  if(!building)return null
  const fallback={building,image:null,hasMeshes:raw.includes(building.encoding==='binary'?binaryTag('m_Meshes'):Buffer.from('"m_Meshes"'))}
  try{
    if(building.encoding==='binary'){
      const cid=binaryIcon(raw,'BuildingPrefab')
      if(cid)fallback.image=await linkedImage(entries,load,stamp,cid)
      return fallback
    }
    if(building.encoding!=='text')return fallback
    // CS II's text notation includes scalar references before quoted values.
    const root=JSON.parse(raw.toString('utf8').trimStart().replace(/([:,\[]\s*)\$fstrref:(?=")/g,'$1'))
    if(!/^(?:\d+\|)?Game\.Prefabs\.BuildingPrefab, Game$/.test(root.$type))return fallback
    const components=root.components?.$rcontent
    const ui=components?.filter(c=>c?.active===true&&/^(?:\d+\|)?Game\.Prefabs\.UIObject, Game$/.test(c.$type))
    const cid=ui?.length===1&&/^assetdb:\/\/global\/([0-9a-f]{32})$/i.exec(ui[0].m_Icon)?.[1]
    if(!cid)return fallback
    fallback.image=await linkedImage(entries,load,stamp,cid)
    return fallback
  }catch{return fallback}
}

const iconId=value=>typeof value==='string'&&/^assetdb:\/\/global\/([0-9a-f]{32})$/i.exec(value)?.[1]
function packReference(raw){
  if(readHeader(raw,raw)?.type!=='AssetPackPrefab')return
  if(raw[0]!==2){
    const root=JSON.parse(raw.toString('utf8').trimStart().replace(/([:,\[]\s*)\$fstrref:(?=")/g,'$1'))
    if(root.active!==true||!/^(?:\d+\|)?Game\.Prefabs\.AssetPackPrefab, Game$/.test(root.$type))return
    const ui=root.components?.$rcontent?.filter(c=>c?.active===true&&/^(?:\d+\|)?Game\.Prefabs\.UIObject, Game$/.test(c.$type))
    return ui?.length===1&&iconId(ui[0].m_Icon)
  }
  return binaryIcon(raw,'AssetPackPrefab')
}
function binaryIcon(raw,rootType){
  // Binary prefabs use tagged UTF-16 strings. Require the active
  // component itself to own the icon, never a loose URL in other metadata.
  const tag=(kind,key)=>Buffer.concat([Buffer.from([kind,1,key.length,0,0,0]),binaryTag(key)])
  const active=tag(0x2b,'active'),components=tag(1,'components')
  const root=raw.indexOf(active),list=raw.indexOf(components)
  const type=binaryTag('Game.Prefabs.UIObject, Game'),ui=raw.indexOf(type)
  if(raw[1]!==47||raw.toString('utf16le',11,11+2*raw.readUInt32LE(7))!=='Game.Prefabs.'+rootType+', Game'||
     root<0||raw[root+active.length]!==1||list<=root||ui<=list||raw.lastIndexOf(type)!==ui||
     raw[ui-11]!==2||raw[ui-10]!==47||raw[ui-5]!==1||raw.readUInt32LE(ui-4)!==type.length/2)return
  const body=raw.subarray(ui+type.length)
  const enabled=body.indexOf(active),icon=tag(0x27,'m_Icon'),at=body.indexOf(icon)
  if(enabled<4||body[enabled+active.length]!==1||at<=enabled||body.lastIndexOf(icon)!==at||
     body.subarray(4,at).includes(binaryTag('Game.Prefabs.'))||
     body.subarray(4,at).includes(Buffer.from([2,47]))||body.subarray(4,at).includes(Buffer.from([2,48]))||
     body.subarray(enabled+active.length,at).includes(active))return
  const start=at+icon.length
  if(body[start]!==1||body.readUInt32LE(start+1)!==49)return
  return iconId(body.toString('utf16le',start+5,start+103))
}
export function packIcon(filename){
  return inspectArchive(filename,{previewId:true,index:async({entries,contents,stamp})=>{
    // Pack definitions are compact. Ignore large building and geometry
    // records, and reject ambiguous, oversized or duplicate definitions.
    const defs=entries.filter(e=>/\.Prefab$/i.test(e.name)&&e.plain<=8192)
    if(defs.length>2048||defs.reduce((n,e)=>n+Math.max(e.bytes,e.plain),0)>8388608)return null
    const ids=new Set()
    for(let i=0;i<defs.length;i+=8){
      const batch=await Promise.all(defs.slice(i,i+8).map(e=>contents(e,16384)))
      for(const raw of batch){
        const id=packReference(raw)
        if(id)ids.add(id.toLowerCase())
      }
      if(ids.size>1)return null
    }
    if(ids.size)return linkedImage(entries,contents,filename+'|'+stamp,[...ids][0])
    return null
  }})
}

// The game stores render references, geometry and texture pages in separate
// containers. A cached index may only be used with the exact same file stamp.
export const archiveStamp=s=>[s.dev,s.ino,s.size,s.mtimeMs,s.ctimeMs].join('|')
export function archiveReader(f,offset){
  async function dataOffset({local,key,method,bytes}){
    const h=await read(f,local,30+key.length)
    if(h.readUInt32LE(0)!==0x04034b50 || h.readUInt16LE(8)!==method || h.readUInt16LE(6)&1 ||
        h.readUInt16LE(26)!==key.length || !h.subarray(30).equals(key)) throw Error('Invalid entry')
    const data=local+30+key.length+h.readUInt16LE(28)
    if(data+bytes>offset)throw Error('Invalid payload bounds')
    return data
  }
  async function contents(entry,max){
    const {bytes,plain,method,crc}=entry
    if(Math.max(bytes,plain)>max)throw Error('Member exceeds preview limit')
    const data=await dataOffset(entry)
    const raw=await read(f,data,bytes)
    const b=method===0?raw:inflateRawSync(raw,{maxOutputLength:Math.max(1,plain)})
    if(b.length!==plain||crc32(b)!==crc)throw Error('Size or CRC mismatch')
    return b
  }
  async function slice(entry,start,length){
    if(entry.method!==0||start<0||length<0||length>524288||start+length>entry.bytes)throw Error('Bad tile range')
    return read(f,(await dataOffset(entry))+start,length)
  }
  return {dataOffset,contents,slice}
}

export async function buildingAssets(filename, id, archiveName, collectIdentities=false, previewId=null, model=false, dependencies=null) {
  return inspectArchive(filename,{id,archiveName,collectIdentities,previewId,model,dependencies})
}
export function modelDirectory(filename,kind,index){
  return inspectArchive(filename,{model:true,kind,index})
}
async function inspectArchive(filename,{id,archiveName,collectIdentities,previewId,model,dependencies,kind,index}){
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
    if (count > (kind==='game'?65535:MAX_ENTRIES) || offset + dirSize > size) throw Error('Directory limit');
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
      if (/\.(SaveGameMetadata|SaveGameData|MapMetadata)$/i.test(name)) return previewId||index?null:{assets:[], limited:false};
      if (/\.Prefab$/i.test(name) || (!previewId&&/\.Prefab\.cid$/i.test(name)) || (model ? /\.(Prefab\.cid|Geometry(\.cid)?|Surface(\.cid)?|VTTexture)$/i.test(name) : previewId && /\.(png|jpe?g)(\.cid)?$/i.test(name))) {
        let local = dir.readUInt32LE(pos + 42);
        const bytes = dir.readUInt32LE(pos + 20), plain = dir.readUInt32LE(pos + 24);
        const method = dir.readUInt16LE(pos + 10);
        // Only stored VT pages allow a bounded slice. Large compressed
        // textures are optional and must not suppress a valid building mesh.
        if(model&&method!==0&&/\.VTTexture$/i.test(name)){pos=next;continue}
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
            (method===0 && bytes!==plain) || (method===8 && Math.max(bytes,plain) > (model?8388608:previewId?4194304:MAX_COMPRESSED_PREFAB))) limited=true;
        else entries.push({name,local,bytes,plain,method,key:dir.subarray(start,nameEnd),crc:dir.readUInt32LE(pos+16)});
      }
      pos=next;
    }
    const {dataOffset,contents,slice}=archiveReader(f,offset)
    if(index){
      if(limited)return null
      const stamp=archiveStamp(before)
      const result=await index({entries,contents,slice,offset,stamp})
      return archiveStamp(await f.stat())===stamp?result:null
    }
    if(previewId){
      if(limited)return null
      let result
      if(model){
        const matches=entries.filter(e=>/\.Prefab$/i.test(e.name)&&memberId(id,archiveName,e.name)===previewId)
        if(matches.length!==1)return null
        const raw=await contents(matches[0],MAX_COMPRESSED_PREFAB)
        const building=readBuildingHeader(raw.subarray(0,SAMPLE),raw.subarray(-SAMPLE))
        if(!building?.lotCells)return null
        const {readModel}=await import('./geometry.mjs')
        const stamp=[filename,archiveStamp(before),crc32(dir)].join('|')
        result={building,parts:await readModel(raw,entries,contents,slice,stamp,dependencies)}
      }else result=await iconFor(entries,contents,id,archiveName,previewId,archiveStamp(before)+'|'+crc32(dir))
      const after=await f.stat()
      return archiveStamp(before)===archiveStamp(after)?result:null
    }
    const seen=new Set(),links=new Map(),zones=new Map()
    for(const e of entries)if(/\.Prefab\.cid$/i.test(e.name))links.set(e.name,e)
    for (const entry of entries) {
      const {name,bytes,plain,method,key}=entry
      if(seen.has(name)) throw Error('Duplicate prefab');
      seen.add(name);
      if(links.has(name))continue
      consumed += key.length + (method === 0 ? Math.min(2*SAMPLE,bytes) : Math.max(plain,bytes));
      if (consumed > MAX_PREFAB_READ) { limited=true; break; }
      let head,tail;
      if(method===0 && bytes>2*SAMPLE) {
        const data=await dataOffset(entry)
        head=await read(f,data,Math.min(bytes,SAMPLE));
        tail=bytes <= SAMPLE ? head : await read(f,data+bytes-SAMPLE,SAMPLE);
      } else {
        const b=await contents(entry,MAX_COMPRESSED_PREFAB)
        head=b.subarray(0,SAMPLE);tail=b.subarray(-SAMPLE);
      }
      const asset=readHeader(head,tail);
      if (asset?.type==='BuildingPrefab') {
        assets.push({id:memberId(id,archiveName,name),...asset,placementVerified:false});
      } else if(asset?.type==='ZonePrefab'&&links.has(name+'.cid')&&zones.size<256&&plain<=131072){
        const cid=(await contents(links.get(name+'.cid'),128)).toString('ascii').toLowerCase()
        if(/^[a-f0-9]{32}$/.test(cid)){
          const b=await contents(entry,131072)
          const zone={zoneName:asset.name,zoneUse:zoneUse(b,asset.name)}
          if(zone.zoneUse==='residential'&&/"m_ScaleResidentials"\s*:\s*false\s*,\s*"m_ResidentialProperties"\s*:\s*1\s*,/.test(b.toString('utf8')))zone.singleHome=true
          Object.assign(asset,zone,{zoneId:cid})
          zones.set(cid,zones.has(cid)?null:zone)
        }
        if(collectIdentities)identities.push(asset)
      } else if (collectIdentities && asset) identities.push(asset);
    }
    for(const a of assets)if(a.zoneId&&zones.get(a.zoneId))Object.assign(a,zones.get(a.zoneId))
    const after=await f.stat();
    if(before.size!==after.size || before.mtimeMs!==after.mtimeMs) throw Error('Archive changed during read');
    return {assets,limited,...(collectIdentities?{identities}:{})};
  } finally { await f.close(); }
}
