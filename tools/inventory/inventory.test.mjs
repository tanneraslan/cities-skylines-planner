import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { deflateRawSync, crc32, zstdCompressSync } from 'node:zlib';
import { previewStamp, readBuildingModel, readBuildingPreview, readThumbnail, scanInventory } from './index.mjs';
import { MeshoptEncoder } from 'meshoptimizer/encoder';

const member=(sourceId,opts={})=>({sourceId,source:'pdx_mods',isEnabled:true,...opts});
const item=(id,opts={})=>({id,source:'pdx_mods',version:'1',displayName:'Example '+id,...opts});
async function setup(t,mods,items,overrides={}) {
  const gameRoot=await mkdtemp(path.join(tmpdir(),'planner-inventory-'));
  t.after(()=>rm(gameRoot,{recursive:true,force:true}));
  const cache=path.join(gameRoot,'.cache','Mods');
  const folders=path.join(cache,'pdx_mods');
  await mkdir(folders,{recursive:true});
  await writeFile(path.join(cache,'playset_config.json'),JSON.stringify({
    configVersion:1,activePlaysetId:'A',playsets:[{id:'A',mods}],...overrides
  }));
  await writeFile(path.join(cache,'pdx_mods_cache.json'),JSON.stringify({configVersion:1,items}));
  return {
    gameRoot,cache,
    async put(folder,filename='game.dll',content='dummy') {
      const p=path.join(folders,folder,filename);
      await mkdir(path.dirname(p),{recursive:true});
      await writeFile(p,content);
    },
    scan:opts=>scanInventory({gameRoot,...opts}),
    preview:(id,version)=>readThumbnail({gameRoot,id,version}),
    picture:options=>readBuildingPreview({gameRoot,...options}),
    shape:options=>readBuildingModel({gameRoot,...options})
  };
}

test('preview polling ignores catalog activity and playset rewrites, but catches changed packages',async t=>{
  const a=member('10',{sourceVersion:'1'}),b=member('20')
  const {gameRoot,cache,put}=await setup(t,[a,b],[])
  const play=async(mods,id='A')=>{
    await writeFile(path.join(cache,'playset_config.json'),JSON.stringify({
      configVersion:1,activePlaysetId:id,playsets:[{id,mods,displayName:'Renamed'}]
    }))
    return previewStamp(gameRoot)
  }
  const before=await previewStamp(gameRoot)
  await writeFile(path.join(cache,'pdx_mods_cache.json'),JSON.stringify({configVersion:1,items:[item('10')]}))
  assert.equal(await previewStamp(gameRoot),before)
  assert.equal(await play([b,a]),before)
  assert.notEqual(await play([b,{...a,isEnabled:false}]),before)
  assert.notEqual(await play([b,{...a,sourceVersion:'21'}]),before)
  assert.notEqual(await play([a,b],'other'),before)
  assert.equal(await play([a,b]),before)
  await put('10_1')
  assert.notEqual(await previewStamp(gameRoot),before)
})

// Minimal synthetic ZIP fixtures. Never depend on a game installation.
function zip(members,zip64=false) {
  const local=[],central=[];
  let offset=0;
  for(const [name,content,method=0] of members) {
    const data=Buffer.from(content), key=Buffer.from(name);
    const packed=method===8?deflateRawSync(data):data;
    const h=Buffer.alloc(30),c=Buffer.alloc(46);
    h.writeUInt32LE(0x04034b50);
    h.writeUInt16LE(20,4);
    h.writeUInt16LE(method,8);
    h.writeUInt32LE(crc32(data),14);
    h.writeUInt32LE(packed.length,18);
    h.writeUInt32LE(data.length,22);
    h.writeUInt16LE(key.length,26);
    c.writeUInt32LE(0x02014b50);
    h.copy(c,6,4,30);
    c.writeUInt32LE(offset,42);
    local.push(h,key,packed);
    central.push(c,key);
    offset+=h.length+key.length+packed.length;
  }
  const end=Buffer.alloc(22), dir=Buffer.concat(central);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(members.length,8);
  end.writeUInt16LE(members.length,10);
  end.writeUInt32LE(dir.length,12);
  end.writeUInt32LE(zip64?0xffffffff:offset,16);
  if (zip64) {
    const ext=Buffer.alloc(76);
    ext.writeUInt32LE(0x06064b50);
    ext.writeBigUInt64LE(44n,4);
    ext.writeBigUInt64LE(BigInt(members.length),24);
    ext.writeBigUInt64LE(BigInt(members.length),32);
    ext.writeBigUInt64LE(BigInt(dir.length),40);
    ext.writeBigUInt64LE(BigInt(offset),48);
    ext.writeUInt32LE(0x07064b50,56);
    ext.writeBigUInt64LE(BigInt(offset+dir.length),64);
    ext.writeUInt32LE(1,72);
    return Buffer.concat([...local,dir,ext,end]);
  }
  return Buffer.concat([...local,dir,end]);
}
const textAsset=JSON.stringify({$type:'0|Game.Prefabs.BuildingPrefab, Game',name:'Foundry',components:[{name:'Ignore'}],m_LotWidth:6,m_LotDepth:8});
test('model follows exact package and content IDs, transforms the vertices and rejects ambiguous or broken data',async t=>{
  const {put,scan,shape,picture}=await setup(t,[member('1')],[item('1')])
  await MeshoptEncoder.ready
  const pos=new Float32Array([1,0,2, 3,4,7, 1,4,9])
  const idx=new Uint32Array([0,1,2])
  const vertices=zstdCompressSync(MeshoptEncoder.encodeVertexBuffer(new Uint8Array(pos.buffer),3,12))
  const indices=zstdCompressSync(MeshoptEncoder.encodeIndexBuffer(new Uint8Array(idx.buffer),3,4))
  const h=Buffer.alloc(138)
  h.writeUInt16LE(1);h.writeUInt32LE(1,2);h.writeUInt32LE(3,6) // meshopt streams
  h.writeUInt32LE(vertices.length,22);h.writeUInt32LE(indices.length,78)
  for(const at of [86,90,102,110])h.writeUInt32LE(3,at)
  const raw=Buffer.concat([h,indices,vertices])
  const one='f'.repeat(32),two='b'.repeat(32)
  const mesh={m_RequireState:0,m_Mesh:'CID:'+one,m_Position:{x:1,y:2,z:3},m_Rotation:{value:{x:0,y:1,z:0,w:0}}}
  const building=JSON.stringify({...JSON.parse(textAsset),active:true,m_Meshes:{$rcontent:[mesh]}})
  const render=JSON.stringify({$type:'Game.Prefabs.RenderPrefab, Game',active:true,m_GeometryAsset:'CID:'+two})
  const entries=[['foundry.Prefab',building],['alias.Prefab',render],['alias.Prefab.cid',one],['mesh.Geometry.cid',two]]
  const write=(data,extra=[])=>put('1_1','example.cok',zip([...entries,['mesh.Geometry',data,8],...extra]))
  await write(raw)
  const [p]=(await scan({includeAssets:true})).packages
  const ref={packageId:p.id,version:p.version,assetId:p.assets[0].id}
  const model=await shape(ref)
  assert.deepEqual([...model.parts[0].positions],[0,2,1,-2,6,-4,0,6,-6])
  const study=await picture(ref)
  assert.equal(study.source,'study')
  assert.equal(study.image.mimeType,'image/png')
  assert.equal(study.image.bytes.readUInt32BE(16),176)
  assert.equal(await picture({...ref,version:'2'}),null)
  const icon=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')
  const cid='1'.repeat(32)
  const ui={$type:'Game.Prefabs.UIObject, Game',active:true,m_Icon:'assetdb://global/'+cid}
  const original=JSON.stringify({...JSON.parse(building),components:{$rcontent:[ui]}})
  await put('1_1','example.cok',zip([['foundry.Prefab',original],...entries.slice(1),['mesh.Geometry',raw,8],
    ['art.png',icon],['art.png.cid',cid]]))
  assert.deepEqual((await picture(ref)).image.bytes,icon)
  const packed=zip([...entries,['mesh.Geometry',raw,8],['unused.VTTexture','compressed',8]])
  // Simulate a large declared optional tile without allocating or extracting it.
  packed.writeUInt32LE(16*1024**2,packed.lastIndexOf(Buffer.from('unused.VTTexture'))-46+24)
  await put('1_1','example.cok',packed)
  assert.deepEqual((await shape(ref)).parts[0].positions,model.parts[0].positions)
  assert.equal(await shape({...ref,version:'2'}),null)
  await write(raw,[['duplicate.Geometry.cid',two]])
  assert.equal(await shape(ref),null)
  assert.equal((await picture(ref)).image,null)
  await write(raw.subarray(0,-1))
  assert.equal(await shape(ref),null)
  const big=Buffer.from(raw);big.writeUInt32LE(0xffffffff,86)
  await write(big)
  assert.equal(await shape(ref),null)

  // An alternate shell in a sibling archive can supply both linked files.
  const shell=zip(entries.slice(0,1))
  const linked=zip([...entries.slice(1),['mesh.Geometry',raw,8]])
  await put('1_1','example.cok',shell)
  await put('1_1','shared.cok',linked)
  assert.equal((await shape(ref)).parts.length,1)
  await put('1_1','duplicate.cok',linked)
  assert.equal(await shape(ref),null)

  // Follow direct dependencies only while the matching mod is enabled.
  for(const [declared,enabled] of [[true,true],[true,false],[false,true]]){
    const dep=await setup(t,[member('1'),member('2',{isEnabled:enabled})],
      [item('1',{dependencies:declared?[{type:'MOD',id:'2'}]:[]}),item('2')])
    await dep.put('1_1','example.cok',shell)
    await dep.put('2_1','shared.cok',linked)
    assert.equal(Boolean(await dep.shape(ref)),declared&&enabled)
  }
})
function binaryAsset() {
  const int=n=>{const b=Buffer.alloc(4);b.writeUInt32LE(n);return b;};
  const string=s=>Buffer.concat([Buffer.from([1]),int(s.length),Buffer.from(s,'utf16le')]);
  return Buffer.concat([Buffer.from([2,47,0,0,0,0]),string('Game.Prefabs.BuildingPrefab, Game'),
    Buffer.from([0,0,0,0,39]),string('name'),string('Warehouse'),Buffer.alloc(8000),
    Buffer.from([23]),string('m_LotWidth'),int(12),Buffer.from([23]),string('m_LotDepth'),int(9)]);
}

test('a building resolves its zone across archives and a service stays out of automatic rows',async t=>{
  const f=await setup(t,[member('1')],[item('1')])
  const cid='a'.repeat(32)
  const zone=JSON.stringify({$type:'Game.Prefabs.ZonePrefab, Game',name:'Market District',
    m_AreaType:1,m_AllowedSold:{$rlength:2}})
  const make=(name,extras=[])=>JSON.stringify({$type:'Game.Prefabs.BuildingPrefab, Game',name,
    components:[{$type:'Game.Prefabs.SpawnableBuilding, Game',active:true,m_ZoneType:'CID:'+cid},...extras],
    m_AccessType:1,m_LotWidth:2,m_LotDepth:3})
  await f.put('1_1','district.cok',zip([['zone.Prefab',zone,8],['zone.Prefab.cid',cid]]))
  await f.put('1_1','members.cok',zip([['A.Prefab',make('Terrace'),8],
    ['B.Prefab',make('School',[{$type:'Game.Prefabs.School, Game',active:true}])]]))
  const {packages}=await f.scan({includeAssets:true,originEvidence:true,prefabs:[],places:[]})
  const assets=packages[0].assets
  const terrace=assets.find(a=>a.name==='Terrace')
  assert.equal(terrace.role,'spawnable')
  assert.equal(terrace.zoneName,'Market District')
  assert.equal(terrace.zoneUse,'mixed')
  assert.equal(terrace.access,'LeftCorner')
  assert.equal(assets.find(a=>a.name==='School').role,'service')
})

test('uses playset and disk evidence independently, excludes catalog-only items',async t=>{
  const {put,scan}=await setup(t,[
    member('1'),member('2',{isEnabled:false}),member('3'),member('4'),member('5',{sourceVersion:'2'}),
    member('6',{sourceVersion:'9'}),member('7')
  ],['1','2','3','4','5','6','7','8','9'].map(id=>item(id)).concat(item('5',{version:'2'})));
  for(const folder of ['1_1','2_1','4_1','4_2','5_1','5_2','6_1','8_1']) await put(folder);
  await put('7_1','.metadata/thumbnail.png');
  const result=await scan();
  assert.deepEqual(result.packages.map(p=>p.status),['enabled','disabled','missing','unresolved','enabled','missing','missing','inactive']);
  assert.equal(result.packages[4].version,'2');
  assert.equal(result.packages[5].installed,false);
  assert.equal(result.packages[6].hasThumbnail,true);
  assert.equal(result.packages[7].enabled,null);
  assert.equal(result.summary.readyForReview,2);
  assert.ok(result.packages.every(p=>!p.placementVerified && p.assetScan==='not-requested'));
  assert.ok(!JSON.stringify(result).includes('planner-inventory-'));
});
test('does not infer activation from unsupported or off-disk playsets',async t=>{
  for(const opts of [{configVersion:99},{playsets:[{id:'A',isOffdisk:true,mods:[member('1')]}]}]) {
    const {put,scan}=await setup(t,[member('1')],[item('1')],opts);
    await put('1_1');
    const {warnings,packages:[p]}=await scan();
    assert.equal(p.status,'unknown');
    assert.equal(p.enabled,null);
    assert.ok(p.installed && !p.readyForReview && warnings.length>0);
  }
});
test('resolves direct dependencies outside filters and flags missing evidence',async t=>{
  const {put,scan}=await setup(t,[member('1'),member('2'),member('3')],[
    item('1',{dependencies:[{type:'MOD',id:'2'}],tags:[{displayName:'Rail'}]}),item('2'),
    item('3',{dependencies:[{type:'DLC',displayName:'Pack'},{type:'MOD',id:'9'}]})
  ]);
  for(const folder of ['1_1','2_1','3_1']) await put(folder);
  assert.equal((await scan({query:'RAIL'})).summary.readyForReview,1);
  const {packages:[p]}=await scan({query:'pdx_mods:3'});
  assert.deepEqual(p.issues,['dlc-entitlement-unknown','required-mod-unconfirmed']);
  assert.equal(p.readyForReview,false);
});
test('distinguishes a pack from an individual item, links exact save names and skips maps and disabled packages',async t=>{
  const {put,scan}=await setup(t,[member('1'),member('2'),member('3',{isEnabled:false})],[item('1'),item('2'),item('3')]);
  await put('1_1','Pack.cok',zip([
    ['a.Prefab',binaryAsset()],['b.Prefab',textAsset,8],['c.Prefab',textAsset.replace('BuildingPrefab','ObjectPrefab')],
    ['d.Prefab',textAsset.replace('BuildingPrefab','NetPrefab')]
  ],true));
  await put('1_1','Map.cok',zip([['a.Prefab',textAsset],['b.MapMetadata','{}']]));
  await put('2_1','Asset.cok',zip([['b.Prefab',textAsset]]));
  await put('3_1','Disabled.cok',zip([['b.Prefab',textAsset]]));
  const prefabs=[{type:'BuildingPrefab',name:'Warehouse'},{type:'NetPrefab',name:'Foundry'}];
  const result=await scan({includeAssets:true,prefabs});
  const [pack,single,disabled]=result.packages;
  assert.equal(result.summary.buildingPrefabs,3);
  assert.equal(pack.assets.length,2);
  assert.equal(single.assets.length,1);
  assert.equal(disabled.assets.length,0);
  const b=pack.assets.find(a=>a.encoding==='binary');
  assert.deepEqual(b.lotCells,{width:12,depth:9});
  assert.equal(b.name,'Warehouse');
  assert.ok(b.referencedBySave && !b.placementVerified);
  const a=pack.assets.find(a=>a.encoding==='text');
  assert.equal(a.referencedBySave,false);
  assert.deepEqual(a.lotCells,{width:6,depth:8});
  assert.notEqual(a.id,single.assets[0].id);
  assert.equal((await scan({includeAssets:true})).packages[1].assets[0].referencedBySave,null);
});
test('origin evidence scans across filters, detects external duplicates and refreshes changed files',async t=>{
  const {put,scan}=await setup(t,[member('1'),member('2')],[item('1'),item('2')]);
  const track=textAsset.replace('BuildingPrefab','TrackPrefab').replace('Foundry','Lead track');
  await put('1_1','d.cok',zip([['a.Prefab',textAsset],['b.Prefab',track]]));
  await put('2_1','e.cok',zip([['a.Prefab',textAsset]]));
  const prefabs=[{type:'BuildingPrefab',name:'Foundry',originGroup:1},{type:'TrackPrefab',name:'Lead track',originGroup:1}];
  const options={query:'Example 1',includeAssets:true,originEvidence:true,prefabs,places:[]};
  const first=await scan(options);
  assert.equal(first.packages.length,1);
  assert.equal(first.packages[0].assets[0].saveEvidence.status,'ambiguous');
  await put('2_1','e.cok',zip([['a.Prefab',textAsset.replace('Foundry','Another asset')]]));
  const second=await scan(options);
  assert.deepEqual(second.packages[0].assets[0].saveEvidence,{
    status:'group-supported',supportingNames:1,placedCount:0,lotMatch:'unknown'
  });
  second.packages[0].assets[0].lotCells.width=999;
  const latest=await scan({...options,places:undefined,prefabs:[]});
  assert.equal(latest.packages[0].assets[0].saveEvidence.status,'not-referenced');
  assert.equal(latest.packages[0].assets[0].lotCells.width,6);
});

test('gives partial results on malformed, corrupt or compressed over-budget archives',async t=>{
  const {put,scan}=await setup(t,[member('1')],[item('1')]);
  const bad=zip([['a.Prefab',textAsset]]);
  bad[45]^=1;
  for (const bytes of ['broken',bad,zip([['a.Prefab',textAsset+' '.repeat(2*1024**2),8]])]) {
    await put('1_1','a.cok',bytes);
    const {packages:[p]}=await scan({includeAssets:true});
    assert.equal(p.assetScan,'partial');
    assert.equal(p.readyForReview,false);
    assert.deepEqual(p.assets,[]);
  }
});

test('building preview requires enabled version, exact prefab and a unique active icon CID',async t=>{
  const {put,picture,scan,preview}=await setup(t,[member('1')],[item('1')])
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')
  const cid='a'.repeat(32)
  const ui={$type:'Game.Prefabs.UIObject, Game',active:true,m_Icon:'assetdb://global/'+cid}
  const prefab=JSON.stringify({...JSON.parse(textAsset),components:{$rcontent:[ui]}})
  const entries=[['A.Prefab',prefab,8],['B.Prefab',textAsset],['art.png',png,8],['art.png.cid',cid]]
  await put('1_1','mill.cok',zip(entries))
  await put('1_1','.metadata/thumbnail.png',png)
  const [p]=(await scan({includeAssets:true})).packages
  const options={packageId:p.id,version:p.version}
  assert.equal(await preview(p.id,'2'),null)
  assert.equal((await preview(p.id,'1')).mimeType,'image/png')
  const assets=p.assets.map(a=>({...options,assetId:a.id}))
  const pictures=await Promise.all(assets.map(picture))
  assert.equal(pictures.filter(v=>v.image===null).length,1)
  const linked=assets[pictures.findIndex(v=>v.image)]
  assert.deepEqual((await picture(linked)).image.bytes,png)
  assert.equal(await picture({...linked,version:'2'}),null)
  assert.equal(await picture({...linked,assetId:p.id+':'+'1'.repeat(24)}),null)
  await put('1_1','mill.cok',zip([...entries,['other.png.cid',cid]]))
  assert.equal((await picture(linked)).image,null)
})

test('a large pack resolves an icon after 256 links and drops ambiguous results when its directory changes',async t=>{
  const {put,picture,scan}=await setup(t,[member('1')],[item('1')])
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')
  const cid='a'.repeat(32)
  const ui={$type:'Game.Prefabs.UIObject, Game',active:true,m_Icon:'assetdb://global/'+cid}
  const prefab=JSON.stringify({...JSON.parse(textAsset),components:{$rcontent:[ui]}})
  const entries=[['A.Prefab',prefab],...Array.from({length:270},(_,i)=>[i+'.png.cid',String(i).padStart(32,'0')]),
    ['art.png',png],['art.png.cid',cid.toUpperCase(),8]]
  await put('1_1','collection.cok',zip(entries))
  const [p]=(await scan({includeAssets:true})).packages
  const ref={packageId:p.id,version:p.version,assetId:p.assets[0].id}
  assert.deepEqual((await picture(ref)).image.bytes,png)
  assert.equal((await picture(ref)).image.mimeType,'image/png')
  entries[1][1]=cid
  await put('1_1','collection.cok',zip(entries))
  assert.equal((await picture(ref)).image,null)
})

test('previews only a selected local raster, detects MIME and strips metadata',async t=>{
  const {put,preview}=await setup(t,[member('1'),member('2')],[item('1'),item('2')]);
  const name='.metadata/thumbnail.png';
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
  await put('1_1',name,png);
  await put('2_1',name,png);
  await put('2_2',name,png);
  for(const id of ['','1','pdx_mods:1/../2','pdx_mods:2','pdx_mods:99']) assert.equal(await preview(id),null);
  assert.deepEqual(await preview('pdx_mods:1'),{mimeType:'image/png',bytes:png});
  const jpg=Buffer.from('ffd8ffe1000641424344ffc0000b080001000101011100ffda0008010100003f0001ffd9','hex');
  await put('1_1',name,jpg);
  const jpeg=await preview('pdx_mods:1');
  assert.equal(jpeg.mimeType,'image/jpeg');
  assert.ok(!jpeg.bytes.includes('ABCD'));
  const oversized=Buffer.from(jpg);
  oversized.writeUInt16BE(4097,15);
  for(const invalid of ['<svg onload="x"></svg>',oversized,png.subarray(0,-1),Buffer.alloc(4*1024**2+1)]) {
    await put('1_1',name,invalid);
    assert.equal(await preview('pdx_mods:1'),null);
  }
});
