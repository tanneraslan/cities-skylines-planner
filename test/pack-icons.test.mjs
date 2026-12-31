import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {crc32,deflateRawSync} from 'node:zlib'
import {png} from '../src/png.mjs'
import {readBuildingPreview,readPackIcon} from '../tools/inventory/index.mjs'
import {buildingAssets} from '../tools/inventory/prefabs.mjs'

function archive(rows){
  const local=[],directory=[]
  let offset=0
  for(const [name,source] of rows){
    const raw=Buffer.from(source),key=Buffer.from(name),payload=deflateRawSync(raw)
    const h=Buffer.alloc(30),entry=Buffer.alloc(46)
    h.writeUInt32LE(0x04034b50)
    h.writeUInt16LE(20,4);h.writeUInt16LE(8,8)
    h.writeUInt32LE(crc32(raw),14);h.writeUInt32LE(payload.length,18)
    h.writeUInt32LE(raw.length,22);h.writeUInt16LE(key.length,26)
    h.copy(entry,6,4);entry.writeUInt32LE(0x02014b50);entry.writeUInt32LE(offset,42)
    local.push(h,key,payload);directory.push(entry,key)
    offset+=h.length+key.length+payload.length
  }
  const end=Buffer.alloc(22),dir=Buffer.concat(directory)
  end.writeUInt32LE(0x06054b50)
  end.writeUInt16LE(rows.length,8);end.writeUInt16LE(rows.length,10)
  end.writeUInt32LE(dir.length,12);end.writeUInt32LE(offset,16)
  return Buffer.concat([...local,dir,end])
}
const cid='ab'.repeat(16)
const uri='assetdb://Global/'+cid
const image=Buffer.from(png(1,1,Buffer.from([0,128,255,255])),'base64')
const text=(active=true,url=uri)=>JSON.stringify({$type:'0|Game.Prefabs.AssetPackPrefab, Game',name:'Sample',active:true,
  components:{$rcontent:[{$type:'1|Game.Prefabs.UIObject, Game',active,m_Icon:url}]}})
function binary(enabled,root='AssetPackPrefab',nested=false){
  const str=s=>Buffer.concat([Buffer.from([1,s.length,0,0,0]),Buffer.from(s,'utf16le')])
  const type=s=>Buffer.concat([Buffer.from([2,47,0,0,0,0]),str('Game.Prefabs.'+s+', Game'),Buffer.alloc(4)])
  const active=on=>Buffer.concat([Buffer.from([43]),str('active'),Buffer.from([Number(on)])])
  return Buffer.concat([type(root),Buffer.from([39]),str('name'),str('Sample'),active(true),
    Buffer.from([1]),str('components'),type('UIObject'),active(enabled),
    ...(nested?[type('OtherComponent'),active(true)]:[]),Buffer.from([39]),str('m_Icon'),str(uri)])
}
async function fixture(t){
  const gameRoot=await mkdtemp(join(tmpdir(),'planner-pack-test-'))
  t.after(()=>rm(gameRoot,{recursive:true,force:true}))
  const cache=join(gameRoot,'.cache','Mods'),dir=join(cache,'pdx_mods','31_4')
  await mkdir(dir,{recursive:true})
  const enable=isEnabled=>writeFile(join(cache,'playset_config.json'),JSON.stringify({
    configVersion:1,activePlaysetId:'city',playsets:[{id:'city',mods:[
      {source:'pdx_mods',sourceId:'31',sourceVersion:'4',isEnabled}]}]}))
  await enable(true)
  const put=(data,extra=[],bytes=image)=>writeFile(join(dir,'example.cok'),archive([
    ['Sample.Prefab',data],['Artwork.png.cid',cid],['Artwork.png',bytes],...extra]))
  const get=(version='4')=>readPackIcon({id:'pdx_mods:31',version,gameRoot})
  return {put,get,enable,dir,gameRoot}
}
test('binary building icons require a unique active UI component on the exact member',async t=>{
  const {put,dir,gameRoot}=await fixture(t)
  const packageId='pdx_mods:31',file='example.cok'
  const make=(enabled,nested)=>binary(enabled,'BuildingPrefab',nested)
  await put(make(true))
  const {assets:[asset]}=await buildingAssets(join(dir,file),packageId,file)
  const get=()=>readBuildingPreview({gameRoot,packageId,version:'4',assetId:asset.id})
  assert.deepEqual((await get()).image.bytes,image)
  await put(make(false))
  assert.equal((await get()).image,null)
  await put(make(true,true))
  assert.equal((await get()).image,null)
  await put(make(true),[['Ambiguous.png.cid',cid]])
  assert.equal((await get()).image,null)
})
test('pack artwork follows active text and binary icon references on the enabled version',async t=>{
  const {put,get,enable}=await fixture(t)
  for(const data of [text(),binary(true)]){
    await put(data)
    assert.deepEqual(await get(),{bytes:image,mimeType:'image/png'})
  }
  assert.equal(await get('3'),null)
  await enable(false)
  assert.equal(await get(),null)
})
test('inactive, ambiguous, external and invalid image references never fall back to filenames',async t=>{
  const {put,get}=await fixture(t)
  for(const data of [binary(false),text(false),text(true,'https://invalid.invalid/image.png'),text().replace('AssetPackPrefab','BuildingPrefab')]){
    await put(data)
    assert.equal(await get(),null)
  }
  await put(text(),[['Another.png.cid',cid]])
  assert.equal(await get(),null)
  await put(text(),[],'<svg>not a raster</svg>')
  assert.equal(await get(),null)
})
