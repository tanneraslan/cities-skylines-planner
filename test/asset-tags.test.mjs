import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {readBuildingHeader} from '../tools/inventory/prefabs.mjs'
import {findBuildings} from '../src/building-search.mjs'
import {assetKey,facetsFor} from '../src/asset-tags.mjs'
import {readTags,writeTags} from '../src/asset-tag-store.mjs'
import {rankInfill} from '../src/palette.mjs'

const building=(name,access)=>({id:name,type:'BuildingPrefab',name,lotCells:{width:3,depth:4},access})
const pkg=(id,name,assets)=>({id,name,assets,version:'1',status:'enabled',enabled:true,installed:true,
  readyForReview:true,requires:[],issues:[],tags:['Creator collection']})
const middle=building('NA_Mixed_L1','Front')
const corner=building('Terrace_L2','RightCorner')
const pack=pkg('p','River Quarter',[corner,middle])
const solo=pkg('q','Depot Works',[building('Warehouse')])
const tags=new Map([[assetKey({packageId:'p',version:'1',assetId:corner.id}),['Tiled roof','Medium density']]])
const find=(options,reviews=[])=>findBuildings({packages:[pack,solo]},reviews,options,tags)

test('read root prefab access types and reject unknown and truncated access fields',()=>{
  const text=code=>Buffer.from(JSON.stringify({$type:'Game.Prefabs.BuildingPrefab, Game',name:'Example',components:[],
    m_AccessType:code,m_LotWidth:2,m_LotDepth:4}))
  assert.equal(readBuildingHeader(text(1),text(1)).access,'LeftCorner')
  assert.equal(readBuildingHeader(text(99),text(99)).access,undefined)
  const int=n=>{const b=Buffer.alloc(4);b.writeUInt32LE(n);return b}
  const str=s=>Buffer.concat([Buffer.from([1]),int(s.length),Buffer.from(s,'utf16le')])
  const head=Buffer.concat([Buffer.from([2,47,0,0,0,0]),str('Game.Prefabs.BuildingPrefab, Game'),
    Buffer.from([0,0,0,0,39]),str('name'),str('Example')])
  const tail=Buffer.concat([Buffer.from([29]),str('m_AccessType'),int(6),int(0),
    Buffer.from([23]),str('m_LotWidth'),int(2),Buffer.from([23]),str('m_LotDepth'),int(4)])
  assert.equal(readBuildingHeader(head,tail).access,'FrontAndBack')
  assert.equal(readBuildingHeader(head,tail.subarray(0,30)).access,undefined)
})

test('single-building packages, collection unions and required tags work without a project',()=>{
  assert.deepEqual(find({filters:{standalone:true}}).matches.map(a=>a.name),['Warehouse'])
  const options={filters:{collections:['p','q'],tags:['Creator collection','tiled ROOF'],position:'corner',density:'medium'}}
  const [a]=find(options).matches
  assert.equal(a.name,corner.name)
  assert.equal(a.facets.access,'RightCorner')
  assert.deepEqual(a.facets.manualTags,['Tiled roof','Medium density'])
  assert.equal(find({match:'prefer',query:'Warehouse',filters:{collections:['p']}}).total,2)
  assert.equal(find({filters:{tags:['unknown']}}).total,0)
  assert.equal(find({filters:{collections:['q'],standalone:false}}).total,0)
})

test('single lookups stop at the strongest available tier and row preferences retain fallback choices',()=>{
  const lookup=query=>find({match:'best',query})
  assert.equal(lookup('river quarter').total,2)
  assert.equal(lookup('river roof').total,1)
  const other=pkg('x','Signature Collection',[building('EE_MixedSignature01')])
  assert.equal(findBuildings({packages:[pack,other]},[],{match:'best',query:'na mixed'}).total,1)
  assert.equal(lookup('river missing').total,2)
  assert.equal(lookup('missing').total,0)
  assert.equal(find({match:'best',query:'missing',width:3}).total,3)
  const pool=find({match:'prefer',query:'river roof'})
  assert.equal(pool.textMatches,1)
  assert.deepEqual(pool.matches.map(a=>a.matchBoost),[6,2,0])
  assert.equal(find({query:'river'}).total,0)
  assert.equal(lookup('river').matches[0].facets.reviewTags.length,0)
  const review={packageId:'p',version:'1',assetId:corner.id,style:['Gothic']}
  assert.equal(find({filters:{tags:['Gothic']}},[{...review,scope:'package-cover'}]).total,0)
  assert.equal(find({filters:{tags:['Gothic']}},[{...review,scope:'asset-preview'}]).total,1)
})

test('do not infer building use from a package name or negative description, or infer density from level',()=>{
  const data=name=>facetsFor({name:'Commercial District'},building(name))
  assert.deepEqual(data('NonCommercialGarage').uses,[])
  assert.deepEqual(data('NA_Mixed_L4').uses,['mixed'])
  assert.equal(data('NA_ResidentialHigh02').density,'high')
  assert.equal(data('NA_ResidentialLowRent_L1').density,'unknown')
  assert.equal(data('NA_Mixed_L5').density,'unknown')
  assert.equal(facetsFor(pack,corner,null,['center']).position,'corner')
})

test('show different buildings before identical level variants on a tie',()=>{
  const matches=['Block_L1','Block_L2','Terrace_L2'].map(name=>({...building(name),packageId:'p',assetId:name}))
  const choices=rankInfill(matches,[],{width:3,depth:4})
  assert.deepEqual(choices.map(c=>c.a.name),['Block_L1','Terrace_L2','Block_L2'])
})

test('tags survive a reopen, are version-specific and reject stale edits',t=>{
  const dir=mkdtempSync(join(tmpdir(),'planner-asset-tags-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true,maxRetries:3}))
  const edit={snapshot:'snapshot',packageId:'pdx_mods:5',assetId:'pdx_mods:5:'+'a'.repeat(24),
    version:'2',tags:['façade','Facade',' Glazed '],previous:[]}
  assert.equal(readTags(dir).size,0)
  assert.deepEqual(writeTags(dir,edit).tags,['façade','Glazed'])
  const previous=readTags(dir).get(assetKey(edit))
  assert.deepEqual(previous,['façade','Glazed'])
  assert.equal(readTags(dir).has(assetKey({...edit,version:'3'})),false)
  assert.throws(()=>writeTags(dir,edit),/changed elsewhere/)
  assert.throws(()=>writeTags(dir,{...edit,packageId:'pdx_mods:6'}),/identity/)
  writeTags(dir,{...edit,tags:[],previous})
  assert.equal(readTags(dir).size,0)
})
