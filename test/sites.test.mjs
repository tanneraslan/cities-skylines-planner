import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { matchSite } from '../src/sites.mjs'
import { scanGameContent } from '../tools/inventory/content.mjs'

const road=(y,height=100,prefab='Small Road')=>({
  kind:'roads',prefab,pts:[-80, -24, 24, 80].flatMap(x=>[x,height,-y])
})
const rails={...road(36),kind:'rails',prefab:'Double Train Track'}
function terrain(network=[road(-8),rails]){
  const spec={width:64,height:64,scale:1}
  return {id:'fixture',bounds:{minX:-128,maxX:128,minZ:-128,maxZ:128},terrain:spec,water:spec,
    heights:new Uint16Array(64*64).fill(100),depths:new Float32Array(64*64),network}
}
const site={id:'parcel',kind:'area',status:'draft',points:[[0,0],[32,0],[32,16],[0,16]]}
const asset={name:'Shed',type:'BuildingPrefab',id:'pdx_mods:1:a',lotCells:{width:4,depth:2}}
const pkg={id:'pdx_mods:1',name:'Works',version:'1',status:'enabled',enabled:true,installed:true,
  readyForReview:true,issues:[],assets:[asset]}

test('tests a measured footprint, frontage and rail in metres with repeatable results',()=>{
  const city=terrain()
  const result=matchSite(city,site,[pkg],{access:'road+rail'})
  assert.deepEqual(result,matchSite(city,site,[pkg],{access:'road+rail'}))
  assert.equal(result.areaM2,512)
  const [m]=result.matches
  assert.deepEqual(m.lotMetres,{width:32,depth:16})
  assert.deepEqual(m.outline,site.points)
  assert.deepEqual(m.center,[16,8])
  assert.equal(m.railDistanceM,20)
  assert.equal(m.roadDistanceM,8)
  assert.equal(m.plausibility,'candidate')
  assert.equal(m.placementVerified,false)
  assert.equal(result.placementVerified,false)
})
test('handles rotated lots and rejects a notch interrupting an otherwise plausible footprint',()=>{
  const rotated=site.points.map(([x,y])=>[(x-y)/Math.SQRT2,(x+y)/Math.SQRT2])
  const city=terrain([])
  const [m]=matchSite(city,{...site,points:rotated},[pkg]).matches
  assert.equal(m.rotationDegrees,45)
  assert.equal(m.plausibility,'check')
  assert.equal(m.roadDistanceM,null)
  const concave=[[0,0],[15,0],[15,14],[17,14],[17,0],[32,0],[32,20],[0,20]]
  assert.equal(matchSite(city,{...site,points:concave},[pkg]).counts.noFit,1)
  assert.throws(()=>matchSite(city,{...site,points:[[0,0],[8,8],[0,8],[8,0]]},[pkg]),/itself/)
  assert.throws(()=>matchSite(city,{...site,kind:'pin'},[pkg]),/area/)
})
test('flags grade-separated or unsuitable lines, wet sites and crossings',()=>{
  const city=terrain([road(-6,112),road(-15,100,'Highway'),road(8),{...rails,prefab:'Subway'}])
  city.depths.fill(2)
  const [m]=matchSite(city,site,[pkg],{access:'road+rail'}).matches
  assert.equal(m.plausibility,'check')
  assert.equal(m.waterDepthM,2)
  assert.deepEqual(m.issues,['network-crosses-lot','water-on-lot','road-frontage-unconfirmed','rail-proximity-unconfirmed'])
  const constrained=terrain([road(-2)])
  assert.ok(matchSite(constrained,site,[pkg]).matches[0].issues.includes('road-clearance-under-4m'))
})
test('excludes unavailable packages and uncertain dependencies, retains only exact individual visual evidence',()=>{
  const blocked=['disabled','inactive','missing','unknown','unresolved'].map(status=>({...pkg,status}))
  for(const issue of ['dlc-entitlement-unknown','required-mod-unconfirmed','asset-scan-incomplete'])
    blocked.push({...pkg,issues:[issue]})
  blocked.push({...pkg,installed:false},{...pkg,enabled:null},{...pkg,readyForReview:false},{...pkg,version:null})
  const review={packageId:pkg.id,version:'1',scope:'in-game',assetId:asset.id}
  const assets=[{...asset,visualReview:review,referencedBySave:true},
    {...asset,id:'pdx_mods:1:b',visualReview:{...review,assetId:'pdx_mods:1:b',version:'0'}},
    {...asset,id:'pdx_mods:1:c',visualReview:{...review,assetId:'pdx_mods:1:c',scope:'package-cover'}},
    {...asset,lotCells:null},{...asset,lotCells:{width:6,depth:6}}]
  const result=matchSite(terrain(),site,[...blocked,{...pkg,assets}])
  assert.equal(result.counts.eligiblePackages,1)
  assert.equal(result.counts.unknownLot,1)
  assert.equal(result.counts.noFit,1)
  assert.equal(result.matches.length,3)
  assert.deepEqual(result.matches.map(m=>m.visualReview),[review,null,null])
  assert.ok(result.matches[0].referencedBySave && !result.matches[0].placementVerified)
  assert.equal(matchSite(terrain(),site,[pkg],{asset:'none'}).counts.buildings,0)
})
test('system content evidence is opt-in and never an enabled package',async t=>{
  const root=await mkdtemp(join(tmpdir(),'planner-content-'))
  t.after(()=>rm(root,{recursive:true,force:true}))
  const dir=join(root,'Cities2_Data','Content','ExamplePack')
  await mkdir(dir,{recursive:true})
  await writeFile(join(dir,'Prefabs.cok'),'broken')
  await writeFile(join(dir,'Blob.cok'),'ignored')
  const result=await scanGameContent({installDir:root})
  assert.equal(result.summary.archives,1)
  assert.ok(result.warnings.includes('content-archive-incomplete'))
  assert.equal(result.packages[0].enabled,null)
  assert.equal(matchSite(terrain(),site,result.packages).counts.eligiblePackages,0)
  assert.ok(!JSON.stringify(result).includes('planner-content-'))
})
