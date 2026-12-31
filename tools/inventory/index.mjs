import { lstat, open, readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { archiveStamp, buildingAssets, packIcon } from './prefabs.mjs';
import { rasterPreview } from './preview.mjs';
import { cachedHeaders, evidenceIndex } from './evidence.mjs';

const numeric = v => typeof v === 'string' && /^\d{1,16}$/.test(v);
const text = v => typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0,180) : '';
const thumbnailName = /^thumbnail\.(png|jpe?g)$/i;
const unique = values => [...new Set(values)];
const nameOf = p => text(p?.displayName);
const pick = (list,limit=60) => Array.isArray(list) ? list.slice(0,limit) : [];

export function defaultGameRoot() {
  if (process.platform !== 'win32') throw Error('Supply a local gameRoot on this platform.');
  return path.join(homedir(),'AppData','LocalLow','Colossal Order','Cities Skylines II');
}

// Avoid cache-controlled paths and download URLs. All children come from
// fixed filenames or non-symlink directory entries inside the selected root.
async function directory(dir) {
  try {
    if (!(await lstat(dir)).isDirectory()) return null;
    return await readdir(dir,{withFileTypes:true});
  } catch { return null; }
}
async function boundedFile(dir,name,max) {
  let f;
  try {
    const filename=path.join(dir,name);
    if (!(await lstat(filename)).isFile()) throw Error();
    f=await open(filename,'r');
    const before=await f.stat();
    if (before.size>max || !before.isFile()) throw Error();
    const b=Buffer.alloc(before.size);
    const {bytesRead}=await f.read(b,0,b.length,0);
    const after=await f.stat();
    if (bytesRead!==before.size || before.size!==after.size || before.mtimeMs!==after.mtimeMs) throw Error();
    return b;
  } finally { await f?.close(); }
}
async function settings(dir,name,max,warnings,code) {
  try {
    const b=await boundedFile(dir,name,max);
    const o=JSON.parse(b.toString('utf8').replace(/^\uFEFF/,''));
    if (o?.configVersion!==1) throw Error();
    return o;
  } catch { warnings.push(code); return null; }
}
const activePlayset = play => Array.isArray(play?.playsets) && typeof play.activePlaysetId==='string' && play.activePlaysetId
  ? play.playsets.find(p=>p?.id===play.activePlaysetId) : null;
const resolveVersion = (candidates,expected) => expected!=null && expected!==''
  ? (candidates.includes(expected)?expected:null) : candidates.length===1 ? candidates[0] : null;

// Only a specific local package can be requested, never a path or URL.
async function resolvePackage({id,gameRoot,version:expected,enabled=false}={}) {
  const key = typeof id==='string' && /^pdx_mods:(\d{1,16})$/.exec(id)?.[1];
  if (!key) return null;
  try {
    const parent = path.resolve(gameRoot??defaultGameRoot(),'.cache');
    const cache = path.join(parent,'Mods');
    const folders = path.join(cache,'pdx_mods');
    for(const dir of [parent,cache,folders])if(!(await lstat(dir)).isDirectory())return null;
    const play = await settings(cache,'playset_config.json',8*1024**2,[],'');
    const selected = activePlayset(play);
    const matches = Array.isArray(selected?.mods)
      ? selected.mods.filter(m=>m?.source==='pdx_mods' && m.sourceId===key) : [];
    if (matches.length>1) return null;
    const pinned=matches[0]?.sourceVersion;
    if((enabled||expected!==undefined)&&matches[0]?.isEnabled!==true)return null;
    if(expected!==undefined&&!numeric(expected))return null;
    if(numeric(pinned)){
      if(expected!==undefined&&expected!==pinned)return null;
      const dir=path.join(folders,key+'_'+pinned);
      return (await lstat(dir)).isDirectory()?dir:null;
    }
    const candidates = (await directory(folders)??[]).filter(e=>e.isDirectory() && e.name.startsWith(key+'_'))
      .map(e=>e.name.slice(key.length+1)).filter(numeric);
    const version = resolveVersion(candidates,pinned);
    if (!version || expected!==undefined && version!==expected) return null;
    return path.join(folders,key+'_'+version);
  } catch { return null; }
}
export async function readThumbnail(options={}) {
  try {
    const folder=await resolvePackage(options);
    if(!folder)return null;
    const dir = path.join(folder,'.metadata');
    const file = (await directory(dir))?.find(e=>e.isFile() && thumbnailName.test(e.name));
    return file ? rasterPreview(await boundedFile(dir,file.name,4*1024**2)) : null;
  } catch { return null; }
}

export async function readPackIcon({id,version,gameRoot}={}){
  if(!numeric(version))return null
  const options={id,version,gameRoot,enabled:true}
  const dir=await resolvePackage(options)
  if(!dir)return null
  try{
    const {archives,truncated}=await payload(dir)
    if(truncated||archives.length>12)return null
    let image=null
    for(const file of archives){
      const found=await packIcon(file)
      if(!found)continue
      if(image)return null
      image=found
    }
    return image&&await resolvePackage(options)===dir?image:null
  }catch{return null}
}

// The catalog includes online metadata that can be rewritten during play.
// Search needs catalog freshness, but a timestamp is not a new set of
// renderable assets. Read only the small playset when its file changes.
let previewCache
export async function previewStamp(gameRoot){
  if(!gameRoot&&process.platform!=='win32')return null
  const root=path.resolve(gameRoot??defaultGameRoot(),'.cache','Mods')
  const name='playset_config.json'
  const [play,folders]=await Promise.all([name,'pdx_mods'].map(n=>lstat(path.join(root,n)).catch(()=>null)))
  const dir=folders?.isDirectory()?archiveStamp(folders):'-'
  const stamp=play?.isFile()?archiveStamp(play):'-'
  if(previewCache?.root===root&&previewCache.stamp===stamp)return previewCache.key+'|'+dir
  const selected=play?.isFile()?activePlayset(await settings(root,name,8*1024**2,[],'')):null
  if(!Array.isArray(selected?.mods))return 'unavailable|'+dir
  const mods=selected.mods.filter(m=>m?.source==='pdx_mods'&&numeric(m.sourceId))
    .map(m=>JSON.stringify([m.sourceId,m.sourceVersion??null,m.isEnabled===true])).sort()
  const key=createHash('sha256').update(JSON.stringify([selected.id,mods])).digest('hex')
  previewCache={root,stamp,key}
  return key+'|'+dir
}

export async function inventoryStamp(gameRoot){
  if(!gameRoot&&process.platform!=='win32')return null
  const root=path.resolve(gameRoot??defaultGameRoot(),'.cache','Mods')
  return (await Promise.all(['playset_config.json','pdx_mods','pdx_mods_cache.json'].map(async name=>{
    const s=await lstat(path.join(root,name)).catch(()=>null)
    return s?[s.ino,s.size,s.mtimeMs,s.ctimeMs].join(':'):'-'
  }))).join('|')
}

export async function readBuildingPreview(options){
  const vanilla=options?.packageId==='cs2:game'
  const resource=vanilla?null:await buildingResource(options,false)
  const member=resource?{building:resource.building,image:resource.image}:null
  // Only an independently verified pack member can fall back to its own
  // geometry. Keep creator artwork first and package covers last.
  if(!vanilla&&(!resource?.hasMeshes||member.image||!member.building.lotCells))return member
  // Use the same linked LOD and bounded 128 px material pages as the
  // whole-block view. Missing materials still produce a neutral study.
  try{
    const model=await readBuildingModel({...options,detail:'area'})
    if(!model)return member
    if(member){
      const {name,lotCells}=member.building
      if(model.building.name!==name||model.building.lotCells.width!==lotCells.width||
        model.building.lotCells.depth!==lotCells.depth)return null
    }
    const {studyThumbnail}=await import('../../src/block-view.mjs')
    const image=studyThumbnail(model)
    return image?{building:model.building,image,source:'study'}:member
  }catch{return member}
}
export const readBuildingModel=async options=>{
  if(options?.packageId!=='cs2:game')return buildingResource(options,true)
  const {vanillaModel}=await import('./vanilla.mjs')
  return vanillaModel(options).catch(()=>null)
}
// Parsing a large catalog for each house can stall a block preview. Keep
// only its direct dependency IDs, never thumbnails, paths or playset state.
let dependencyCache
async function dependencyIds(cache,id,version){
  const name='pdx_mods_cache.json',file=path.join(cache,name)
  const stat=await lstat(file).catch(()=>null)
  if(!stat?.isFile())return []
  const stamp=archiveStamp(stat)
  if(dependencyCache?.file!==file||dependencyCache.stamp!==stamp){
    const job=(async()=>{
      const byVersion=new Map(),meta=await settings(cache,name,96*1024**2,[],'')
      if(!Array.isArray(meta?.items)||meta.items.length>100000)return byVersion
      for(const mod of meta.items){
        if(mod?.source!=='pdx_mods'||!numeric(mod.id)||!numeric(mod.version))continue
        const key='pdx_mods:'+mod.id+':'+mod.version
        const required=mod.dependencies
        const ids=!byVersion.has(key)&&Array.isArray(required)&&required.length<=64
          ?unique(required.filter(d=>d?.type==='MOD'&&numeric(d.id)).map(d=>'pdx_mods:'+d.id)):[]
        byVersion.set(key,ids.length<=8?ids:[])
      }
      return byVersion
    })()
    dependencyCache={file,stamp,job}
  }
  const ids=(await dependencyCache.job).get(id+':'+version)??[]
  return ids.length&&archiveStamp(await lstat(file))===stamp?ids:[]
}
// Resolve each direct dependency against the current enabled playset.
async function linkedArchives(id,version,gameRoot){
  const cache=path.join(gameRoot??defaultGameRoot(),'.cache','Mods')
  const ids=await dependencyIds(cache,id,version)
  if(!ids.length)return {}
  const archives=[],sources=[]
  for(const dep of ids){
    if(dep===id)continue
    const opts={id:dep,enabled:true,gameRoot}
    const dir=await resolvePackage(opts)
    if(!dir)continue
    const group=await payload(dir)
    if(group.truncated||archives.length+group.archives.length>12)return {}
    archives.push(...group.archives)
    sources.push({opts,dir})
  }
  const {modelIndex}=await import('./geometry-archive.mjs')
  const indices=[]
  for(const file of archives)indices.push(await modelIndex(file))
  return {indices,sources}
}
async function buildingResource({packageId:id,version,assetId,gameRoot,detail}={},model){
  if(!numeric(version)||typeof assetId!=='string'||!assetId.startsWith(id+':')||
    !/^pdx_mods:\d{1,16}:[a-f0-9]{24}$/.test(assetId))return null
  const dir=await resolvePackage({id,version,gameRoot})
  if(!dir)return null
  const {archives,truncated}=await payload(dir)
  let dependencies,siblings
  async function linked(sourceFile,cid){
    const {modelIndex,uniqueLink}=await import('./geometry-archive.mjs')
    if(archives.length>1){
      if(truncated||archives.length>12)return null
      if(!siblings){
        siblings=[]
        for(const file of archives)if(file!==sourceFile)siblings.push(await modelIndex(file))
      }
      const local=await uniqueLink(siblings,cid)
      if(local)return local
    }
    dependencies??=await linkedArchives(id,version,gameRoot)
    if(!dependencies.indices)return null
    return uniqueLink(dependencies.indices,cid)
  }
  for(const file of archives.slice(0,64)){
    const name=path.relative(dir,file).split(path.sep).join('/')
    const found=await buildingAssets(file,id,name,false,assetId,model,{detail,linked:cid=>linked(file,cid)}).catch(()=>null)
    if(found){
      for(const source of dependencies?.sources??[])if(await resolvePackage(source.opts)!==source.dir)return null
      return await resolvePackage({id,version,gameRoot})===dir?found:null
    }
  }
  return null
}
async function payload(dir) {
  const files=[], archives=[];
  let truncated=false, thumbnail=false, budget=5000;
  async function walk(folder,depth) {
    const children=await directory(folder);
    if (!children) {truncated=true;return;}
    for(const ent of children) {
      if (--budget<0) {truncated=true;return;}
      const child=path.join(folder,ent.name);
      if(depth===0 && ent.name==='.metadata' && ent.isDirectory()) {
        thumbnail=(await directory(child))?.some(e=>e.isFile() && thumbnailName.test(e.name))??false;
      }
      if(ent.name.startsWith('.')) continue;
      if(ent.isDirectory()) {
        if(depth<4) await walk(child,depth+1); else truncated=true;
      } else if(ent.isFile() && /\.(cok|dll|bundle|prefab|ail|mjs|loc|surface|texture|ttf)$/i.test(ent.name)) {
        if (!((await lstat(child).catch(()=>null))?.size>0)) continue;
        files.push(child);
        if(/\.cok$/i.test(child)) archives.push(child);
      }
    }
  }
  await walk(dir,0);
  return {installed:files.length>0,archives,thumbnail,truncated};
}

export async function scanInventory({gameRoot=defaultGameRoot(),query='',includeAssets=false,prefabs,places,originEvidence=false}={}) {
  const root=path.resolve(gameRoot), cache=path.join(root,'.cache','Mods'), folders=path.join(cache,'pdx_mods');
  const warnings=[];
  if (!await directory(path.join(root,'.cache')) || !await directory(cache))
    throw Error('No readable CS II mod cache at this game root.');
  const play=await settings(cache,'playset_config.json',8*1024**2,warnings,'playset-unreadable-or-unsupported');
  const meta=await settings(cache,'pdx_mods_cache.json',96*1024**2,warnings,'metadata-unreadable-or-unsupported');
  const selected=activePlayset(play);
  const active=Array.isArray(selected?.mods) && selected.isOffdisk!==true;
  if(!active) warnings.push(selected?.isOffdisk?'playset-off-disk':'active-playset-unknown');
  const members=new Map(), catalog=new Map(), versions=new Map();
  for(const entry of Array.isArray(selected?.mods)?selected.mods:[]) {
    if(entry?.source!=='pdx_mods'||!numeric(entry.sourceId)) {warnings.push('unsupported-source');continue;}
    if(members.has(entry.sourceId)) {members.set(entry.sourceId,null);warnings.push('duplicate-playset-id');}
    else members.set(entry.sourceId,entry);
  }
  if(meta && !Array.isArray(meta.items)) warnings.push('invalid-catalog');
  for(const entry of Array.isArray(meta?.items)?meta.items:[]) {
    if(entry?.source!=='pdx_mods'||!numeric(entry.id)) continue;
    if(!catalog.has(entry.id)) catalog.set(entry.id,new Map());
    catalog.get(entry.id).set(String(entry.version),entry);
  }
  const dirs=await directory(folders);
  if(!dirs) warnings.push('package-directory-unavailable');
  for(const e of dirs??[]) {
    if(!e.isDirectory()) continue;
    const m=/^(\d{1,16})_(\d{1,16})$/.exec(e.name);
    if(!m) {warnings.push('unrecognized-package-directory'); continue;}
    if(!versions.has(m[1])) versions.set(m[1],[]);
    versions.get(m[1]).push(m[2]);
  }

  const registry=Array.isArray(prefabs) ? new Set(prefabs.filter(p=>p?.type==='BuildingPrefab').map(p=>p.name)) : null;
  const needle=text(query).toLowerCase();
  const records=[], evidence=new Map();
  const ids=unique([...members.keys(),...versions.keys()]).sort();
  for (const key of ids) {
    const id='pdx_mods:'+key;
    const member=members.get(key), candidates=(versions.get(key)??[]).sort();
    const enabled=active && typeof member?.isEnabled==='boolean' ? member.isEnabled : null;
    const expected=member?.sourceVersion;
    const pinned=expected!=null && expected!=='';
    const version=resolveVersion(candidates,expected);
    const exact=version && catalog.get(key)?.get(version);
    const latestKnown=exact||catalog.get(key)?.values().next().value;
    const name=nameOf(latestKnown)||id;
    const issues=[];
    if(!version && candidates.length>1 && !pinned) issues.push('ambiguous-installed-versions');
    if(!version && pinned) issues.push('pinned-version-missing');
    if(!exact) issues.push('no-matching-metadata');
    if(expected && !numeric(expected)) issues.push('unrecognized-pin');
    if(!active || (members.has(key)&&enabled===null)) issues.push('activation-unknown');
    const dir=version && path.join(folders,key+'_'+version);
    const disk=dir ? await payload(dir) : null;
    if(disk?.truncated) issues.push('scan-incomplete');
    if(disk && !disk.installed) issues.push('no-recognized-payload');
    const installed=!!disk?.installed;
    const status=!active || (members.has(key)&&enabled===null) ? 'unknown'
      : !members.has(key) ? 'inactive' : !enabled ? 'disabled'
      : issues.includes('ambiguous-installed-versions') ? 'unresolved' : !installed ? 'missing' : 'enabled';
    const deps=pick(exact?.dependencies,500);
    if(Array.isArray(exact?.dependencies)&&exact.dependencies.length>deps.length) issues.push('dependency-list-truncated');
    const requires=unique(deps.filter(d=>d?.type==='MOD' && numeric(d.id)).map(d=>'pdx_mods:'+d.id));
    const dlc=unique(deps.filter(d=>d?.type==='DLC').map(nameOf).filter(Boolean));
    if(deps.some(d=>d?.type==='DLC')) issues.push('dlc-entitlement-unknown');
    if(deps.some(d=>d?.type!=='DLC' && (d?.type!=='MOD'||!numeric(d?.id)))) issues.push('unknown-dependency');
    const record={id,name,status,enabled,installed,version,
      tags:unique(pick(exact?.tags).map(nameOf).filter(Boolean)),
      hasThumbnail:!!disk?.thumbnail, requires,dlc,issues,assets:[],
      assetScan:'not-requested',placementVerified:false,readyForReview:false};
    records.push(record);
    evidence.set(id,{dir,archives:disk?.archives??[],record});
  }

  const packages=[];
  const zoneRefs=new Map()
  const census=originEvidence && includeAssets ? evidenceIndex(prefabs,places) : null;
  let archiveBudget=2048,headerBudget=250000;
  for (const pkg of records) {
    const selected=!needle || [pkg.name,pkg.id,...pkg.tags].some(s=>s.toLowerCase().includes(needle));
    if (!selected && !census) continue;
    if(pkg.requires.some(id=>evidence.get(id)?.record.status!=='enabled')) pkg.issues.push('required-mod-unconfirmed');
    if(includeAssets && pkg.status==='enabled') {
      const {dir,archives}=evidence.get(pkg.id);
      pkg.assetScan=archives.length?'headers':'no-archives';
      for(const file of archives.slice(0,256)) {
        if(census && (archiveBudget--<=0 || headerBudget<=0)) {
          warnings.push('origin-census-budget-reached');
          pkg.assetScan='partial';
          break;
        }
        try {
          const name=path.relative(dir,file).split(path.sep).join('/');
          const index=census ? await cachedHeaders(file,pkg.id,name) : await buildingAssets(file,pkg.id,name);
          if(index.limited) pkg.assetScan='partial';
          if(census) {
            headerBudget-=index.assets.length+(index.identities?.length??0);
            census.collect(pkg.id,index.assets);
            census.collect(pkg.id,index.identities);
            for(const item of index.identities??[])if(item.type==='ZonePrefab'&&item.zoneId){
              const old=zoneRefs.get(item.zoneId)
              if(old===undefined)zoneRefs.set(item.zoneId,item)
              else if(old?.zoneName!==item.zoneName||old?.zoneUse!==item.zoneUse)zoneRefs.set(item.zoneId,null)
            }
          }
          if(selected) for(const asset of index.assets)
            pkg.assets.push({...asset,lotCells:asset.lotCells && {...asset.lotCells},referencedBySave:registry?registry.has(asset.name):null});
        } catch {pkg.assetScan='partial';}
      }
      if(archives.length>256) pkg.assetScan='partial';
      if(pkg.assetScan==='partial') {
        pkg.issues.push('asset-scan-incomplete');
        if(census) warnings.push('origin-census-partial');
      }
      pkg.assets.sort((a,b)=>a.id.localeCompare(b.id));
    }
    pkg.readyForReview=pkg.status==='enabled' && pkg.issues.length===0;
    if(selected) packages.push(pkg);
  }
  if(census) {
    census.finish();
    for(const pkg of packages) for(const a of pkg.assets){
      a.saveEvidence=census.assess(pkg.id,a)
      const zone=zoneRefs.get(a.zoneId)
      if(zone&&!a.zoneName){a.zoneName=zone.zoneName;a.zoneUse=zone.zoneUse;if(zone.singleHome)a.singleHome=true}
    }
  }
  const summary={packages:packages.length,buildingPrefabs:packages.reduce((sum,p)=>sum+p.assets.length,0),
    readyForReview:packages.filter(p=>p.readyForReview).length,byStatus:{}};
  for(const {status} of packages) summary.byStatus[status]=(summary.byStatus[status]??0)+1;
  return {schemaVersion:1,summary,warnings:unique(warnings),packages};
}
