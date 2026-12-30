import test from 'node:test'
import assert from 'node:assert/strict'
import {facetsFor,matchesFilters} from '../src/asset-tags.mjs'
import {gameBuildings,objectIndex} from '../tools/inventory/vanilla.mjs'

test('a specific zone from one pack can mix with a whole second pack',()=>{
  const item={role:'spawnable',name:'NA_ResidentialLow01_L5_4x6',zoneName:'NA Residential Low'}
  const low=facetsFor({id:'cs2:game'},item)
  const high=facetsFor({id:'cs2:game'},{...item,zoneName:'NA Residential High'})
  const other=facetsFor({id:'c'},item)
  assert.equal(low.groupName,'North American Low-density Residential')
  assert.equal(low.density,'low')
  assert.equal(high.density,'high')
  assert.notEqual(low.groupId,other.groupId)
  assert.equal(low.groupId,facetsFor({id:'cs2:game'},{...item,name:'Other'}).groupId)
  const f={groups:[low.groupId],collections:['c']}
  assert.equal(matchesFilters(low,'cs2:game',f),true)
  assert.equal(matchesFilters(high,'cs2:game',f),false)
  assert.equal(matchesFilters(other,'c',f),true)
  assert.equal(matchesFilters(other,'c',{...f,density:'high'}),false)
})

test('display names retain distinguishing variants and respect mixed-use overrides',()=>{
  const home=facetsFor({id:'a'},{name:'ACN01_PrairieSquare_B_4D_3x4',zoneUse:'residential',singleHome:true})
  assert.equal(home.displayName,'Prairie Square B')
  assert.equal(home.densitySource,'single home')
  const tower=facetsFor({id:'a'},{name:'NA_ResidentialHigh01CornerL_L4_3x5'})
  assert.equal(tower.displayName,'High-density Residential 1 Left corner')
  const shop=facetsFor({id:'b'},{name:'NA_DetroitCorridorResidentialLowNeoGeorgian_L4_2x4',
    zoneName:'Commercial Corridor',zoneUse:'mixed',access:'LeftCorner',role:'spawnable'})
  assert.equal(shop.rowUse,'mixed')
  assert.equal(shop.displayName,'Detroit Corridor Neo Georgian')
  assert.equal(shop.density,'unknown')
  assert.equal(shop.position,'corner')
})

const int=n=>{const b=Buffer.alloc(4);b.writeUInt32LE(n);return b}
const ref=id=>Buffer.concat([int(0),int(id),int(0)])
const str=s=>Buffer.concat([int(s.length),Buffer.from(s),Buffer.alloc((4-s.length%4)%4)])
const mono=(type,name,...rest)=>Buffer.concat([Buffer.alloc(16),int(1),int(type),int(0),str(name),...rest])
const prefab=(type,name,ids,...tail)=>mono(type,name,int(1),int(0),int(0),int(ids.length),...ids.map(ref),...tail)

test('validate spawnable zone and mesh links and skip gated cross-package references',()=>{
  const names=new Map([[1,'BuildingPrefab'],[2,'SpawnableBuilding'],[3,'ZonePrefab'],[4,'UIObject'],
    [5,'RenderPrefab'],[6,'ContentPrerequisite'],[7,'UnityObjectsMap']])
  const tr=Buffer.alloc(28)
  tr.writeFloatLE(7,0);tr.writeFloatLE(1,24)
  const src=new Map([
    [10,prefab(1,'NA_ResidentialLow01_L5_4x6',[11],int(1),ref(14),tr,int(0),int(0),int(0),int(1),int(4),int(6))],
    [11,mono(2,'SpawnableBuilding',int(1),ref(12),int(0),int(5))],
    [12,prefab(3,'NA Residential Low',[13])],
    [13,mono(4,'UIObject')],
    [14,prefab(5,'BuildingMesh',[],Buffer.alloc(16,0x12),int(1),Buffer.alloc(16,0x34))],
    [15,mono(6,'ContentPrerequisite')],
    [16,mono(7,'PrefabsMap',int(4),...['a','b','c','d'].map(c=>str(c.repeat(32))),int(4),ref(12),ref(14),ref(17),ref(18))],
    [17,prefab(5,'ModReferencedMesh',[],Buffer.alloc(16,0x98),int(0))],
    [18,prefab(5,'GatedRender',[15],Buffer.alloc(16,0x76),int(0))]
  ])
  const zones=new Map(),renders=new Map()
  const run=()=>gameBuildings({ids:src.keys(),get:id=>src.get(id)},names,zones,renders)
  const list=run()
  assert.equal(list.length,1)
  const [a]=list
  assert.deepEqual(a.lotCells,{width:4,depth:6})
  assert.equal(a.access,'LeftCorner')
  assert.equal(a.zoneName,zones.get('a'.repeat(32)))
  const [mesh]=a.meshes
  assert.deepEqual(mesh.position,[7,0,0])
  assert.equal(mesh.geometry,'CID:'+'21'.repeat(16))
  assert.deepEqual(mesh.surfaces,['CID:'+'43'.repeat(16)])
  assert.equal(mesh.geometry,renders.get('b'.repeat(32)).geometry)
  assert.equal(renders.get('c'.repeat(32)).geometry,'CID:'+'89'.repeat(16))
  assert.ok(!renders.has('d'.repeat(32)))
  src.set(12,prefab(3,'NA Residential Low',[13,15]))
  assert.equal(run().length,0)
  src.set(12,prefab(3,'NA Residential Low',[13]))
  src.get(10).writeUInt32LE(5,src.get(10).length-4)
  assert.equal(run().length,0)
  src.get(10).writeUInt32LE(6,src.get(10).length-4)
  src.delete(14)
  assert.equal(run().length,0)
})

test('unsupported or out-of-bounds game object tables fail closed',()=>{
  const header=Buffer.alloc(48)
  header.writeUInt32BE(22,8)
  header.writeBigUInt64BE(300n,24)
  header.writeBigUInt64BE(256n,32)
  const meta=Buffer.concat([Buffer.from('2022.3\0'),int(19),Buffer.alloc(1),
    int(1),int(115),Buffer.alloc(19),int(1),Buffer.alloc(1),
    int(7),int(0),int(1),int(0),int(40),int(0)])
  assert.deepEqual(objectIndex(header,meta,300).get(7),{type:115,start:257,length:40})
  meta.writeUInt32LE(45,meta.length-8)
  assert.throws(()=>objectIndex(header,meta,300))
  header.writeUInt32BE(23,8)
  assert.throws(()=>objectIndex(header,meta,300))
})
