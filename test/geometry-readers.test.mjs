import test from 'node:test'
import assert from 'node:assert/strict'
import {zstdCompressSync} from 'node:zlib'
import {MeshoptEncoder} from 'meshoptimizer/encoder'
import {binaryPrefab} from '../tools/inventory/geometry-binary.mjs'
import {assembleMeshes,decodeGeometry,readModel} from '../tools/inventory/geometry.mjs'

// All records are synthetic. No game installation or external assets.
const cid=n=>'CID:'+String(n).repeat(32)
const bytes=(...values)=>Buffer.concat(values.map(v=>typeof v==='number'?Buffer.from([v]):v))
const u=n=>{const b=Buffer.alloc(4);b.writeUInt32LE(n);return b}
const string=s=>bytes(1,u(s.length),Buffer.from(s,'utf16le'))
const field=(tag,name)=>bytes(tag,string(name))
const type=name=>bytes(47,u(0),string('Game.Prefabs.'+name+', Game'))
const root=(name,active=1)=>bytes(2,type(name),u(1),field(39,'name'),string('Foundry'),field(43,'active'),active,0)
const array=(name,t)=>bytes(field(1,name),type(t),u(3),6,u(1),u(0))
const scalar=(name,v)=>bytes(field(31,name),Buffer.from(Float32Array.of(v).buffer))
const vector=(x,y,z)=>bytes(scalar('x',x),scalar('y',y),scalar('z',z))
function building(ref=cid(1),used=0){
  return bytes(root('BuildingPrefab'),array('m_Meshes','ObjectMeshInfo[]'),2,type('ObjectMeshInfo'),u(5),
    field(50,'m_Mesh'),string(ref),field(3,'m_Position'),48,u(7),vector(2,0,1),5,
    field(3,'m_Rotation'),48,u(8),field(3,'value'),48,u(9),vector(0,0,0),scalar('w',1),5,5,
    field(29,'m_RequireState'),u(used),u(0),5,7,5,field(43,'m_Circular'),0,
    field(29,'m_AccessType'),u(0),u(0),field(23,'m_LotWidth'),u(4),field(23,'m_LotDepth'),u(4),5)
}
function render(impostor=0){
  return bytes(root('RenderPrefab'),array('m_LodMeshes','RenderPrefab[]'),51,string(cid(3)),7,5,
    field(50,'m_GeometryAsset'),string(cid(2)),array('m_SurfaceAssets','SurfaceAsset[]'),51,string(cid(4)),7,5,
    field(43,'m_IsImpostor'),impostor)
}
function geometry({wide=false,last=2,meshopt=false,coords=Float32Array.of(0,0,0,1,1,1)}={}){
  const pack=(data,index=false)=>{
    const encode=index?MeshoptEncoder.encodeIndexBuffer:MeshoptEncoder.encodeVertexBuffer
    return zstdCompressSync(meshopt?encode(new Uint8Array(data.buffer),3,data.byteLength/3):data)
  }
  const indices=pack((wide?Uint32Array:Uint16Array).of(0,1,last),true)
  const vertices=pack(Float32Array.of(0,0,0,1,1,0,1,0,1))
  const uv=pack(coords)
  const header=Buffer.alloc(138)
  header.writeUInt16LE(1);header.writeUInt32LE(1,2);header.writeUInt32LE(meshopt?3:2,6)
  header.writeUInt32LE(vertices.length,22);header.writeUInt32LE(uv.length,38);header.writeUInt32LE(indices.length,78)
  for(const pos of [86,90,102])header.writeUInt32LE(3,pos)
  return bytes(header,indices,vertices,uv)
}

test('binary building and render records use exact mesh IDs, transforms and base state',async()=>{
  const game='UnityGUID:'+'b'.repeat(32)
  assert.equal(binaryPrefab(building(game)).m_Meshes.$rcontent[0].m_Mesh,game)
  assert.throws(()=>binaryPrefab(building('../mesh')))
  assert.throws(()=>binaryPrefab(building().subarray(0,-1)))
  assert.throws(()=>binaryPrefab(render(1)))
  assert.deepEqual(binaryPrefab(render()).lods,[cid(3)])
  assert.deepEqual(binaryPrefab(render()).m_SurfaceAssets.$rcontent,[cid(4)])
  const entries=[['A.Prefab.cid',Buffer.from(cid(1).slice(4))],['A.Prefab',render()],
    ['B.Geometry.cid',Buffer.from(cid(2).slice(4))],['B.Geometry',geometry()]]
    .map(([name,data])=>({name,plain:data.length,data}))
  const read=b=>readModel(b,entries,e=>e.data,null,null,{detail:'area'})
  const [part]=await read(building()) // absent LOD falls back to the parent
  assert.deepEqual([...part.positions],[2,0,1,3,1,1,3,0,2])
  await assert.rejects(read(building(cid(1),1)))
  entries[0].data=Buffer.from('b'.repeat(32))
  const [variant]=await read(building('cid:'+'B'.repeat(32)))
  assert.deepEqual(variant.positions,part.positions)
  entries.push({...entries[0],name:'alias.Prefab.cid',data:Buffer.from('B'.repeat(32))})
  await assert.rejects(read(building('CID:'+'b'.repeat(32))))
})

test('raw v1 geometry honors index widths, UVs, vertex bounds and decode limits',async()=>{
  for(const wide of [false,true]){
    const [part]=await decodeGeometry(geometry({wide}))
    assert.deepEqual([...part.indices],[0,1,2])
    assert.deepEqual([...part.uv],[0,0,0,1,1,1])
  }
  await assert.rejects(decodeGeometry(geometry({last:3})))
  await assert.rejects(decodeGeometry(geometry(),{vertices:2,indices:3}))
  const data=geometry()
  data.writeUInt32LE(4,110)
  await assert.rejects(decodeGeometry(data))
  data.writeUInt32LE(3,110)
  data.writeUInt32LE(99,6)
  await assert.rejects(decodeGeometry(data))
})

test('meshopt streams preserve both UV precisions without painting invalid UVs',async()=>{
  await MeshoptEncoder.ready
  const meshes=binaryPrefab(building()).m_Meshes.$rcontent
  const read=()=>({m_GeometryAsset:cid(2),m_SurfaceAssets:{$rcontent:[cid(4)]}})
  for(const format of [Float16Array,Float32Array]){
    const coords=format.of(.25,-.5,.3,1.125,1,0)
    const tile=new Uint8Array(128*128*4)
    const load=()=>geometry({meshopt:true,coords})
    const [part]=await assembleMeshes(meshes,read,load,id=>id===cid(4)?tile:null,'area')
    assert.deepEqual([...part.uv],[...coords])
    assert.equal(part.tile,tile)
    coords[0]=Infinity
    const [fallback]=await decodeGeometry(load())
    assert.equal(fallback.uv,undefined)
    assert.deepEqual([...fallback.indices],[0,1,2])
  }
})

test('repeated external surfaces stay textured after the two distinct reads are used',async()=>{
  const asset=binaryPrefab(building())
  const [mesh]=asset.m_Meshes.$rcontent
  asset.m_Meshes.$rcontent=[1,2,1,3,2].map(n=>({...mesh,m_Mesh:cid(n)}))
  const rawGeometry=geometry(),lookups=[],reads=[],tiles=[new Uint8Array(4),new Uint8Array(4)]
  const linked=async id=>{
    const n=Number(id[4])
    if(n===4)return {name:'body.Geometry',plain:rawGeometry.length,load:()=>rawGeometry}
    if(n<=3){
      const raw=Buffer.from(JSON.stringify({active:true,$type:'Game.Prefabs.RenderPrefab, Game',
        m_GeometryAsset:cid(4),m_SurfaceAssets:{$rcontent:[cid(4+n)]}}))
      return {name:'body.Prefab',plain:raw.length,load:()=>raw}
    }
    lookups.push(n)
    return {name:'face.Surface',texture:async()=>{reads.push(n);return tiles[n-5]}}
  }
  const parts=await readModel(Buffer.from(JSON.stringify(asset)),[],null,null,null,{linked,detail:'area'})
  assert.deepEqual(lookups,[5,6])
  assert.deepEqual(reads,[5,6])
  const [brick,roof]=tiles
  for(const [i,tile] of [brick,roof,brick,undefined,roof].entries())assert.equal(parts[i].tile,tile)
})

test('repeated wings share a geometry read without sharing transforms, materials or archive namespaces',async()=>{
  const [wing]=binaryPrefab(building()).m_Meshes.$rcontent
  const local=cid(1),variant=cid(2),game={id:cid(3)}
  const meshes=[local,variant,local,game].map((m_Mesh,i)=>({...wing,m_Mesh,m_Position:{x:i*4,y:0,z:1}}))
  const renders=[],reads=[]
  const read=id=>{
    renders.push(id)
    return {m_GeometryAsset:id===game?{id:cid(4)}:cid(4),m_SurfaceAssets:{$rcontent:[id]}}
  }
  const load=id=>{reads.push(id);return geometry()}
  const parts=await assembleMeshes(meshes,read,load,id=>id,'area')
  assert.deepEqual(reads,[cid(4),{id:cid(4)}])
  assert.deepEqual(renders,[local,variant,game])
  assert.deepEqual(parts.map(p=>p.tile),[local,variant,local,game])
  assert.deepEqual(parts.map(p=>p.positions[0]),[0,4,8,12])
  assert.deepEqual(parts.map(p=>p.positions[2]),[1,1,1,1])
})

test('a repeated mesh still spends the vertex budget and switches to its own linked LOD',async()=>{
  const [wing]=binaryPrefab(building()).m_Meshes.$rcontent
  // 31 instances fit, the 32nd would exceed 240,000 vertices.
  const main=geometry(),count=7501
  const points=new Float32Array(count*3)
  points.set([0,0,0,1,1,0,1,0,1])
  const body=zstdCompressSync(points)
  const prefix=main.subarray(0,138+main.readUInt32LE(78))
  prefix.writeUInt32LE(body.length,22)
  prefix.writeUInt32LE(0,38)
  prefix.writeUInt32LE(count,86)
  const read=id=>({m_GeometryAsset:id,lods:id===cid(1)?[cid(2)]:[]})
  const calls=[]
  const load=id=>{calls.push(id);return id===cid(1)?bytes(prefix,body):geometry()}
  const parts=await assembleMeshes(Array(32).fill(wing),read,load,null,'full')
  assert.deepEqual(calls,[cid(1),cid(2)])
  assert.equal(parts[30].positions.length,count*3)
  assert.equal(parts[31].positions.length,9)
})

test('area detail takes an explicit linked LOD and recovers if a level is malformed',async()=>{
  const meshes=binaryPrefab(building()).m_Meshes.$rcontent
  const ids=[]
  const read=id=>({m_GeometryAsset:id,lods:id===cid(1)?[cid(2)]:[]})
  const source=id=>{ids.push(id);return geometry({last:id===cid(1)?4:2})}
  await assembleMeshes(meshes,read,source,null,'area')
  assert.deepEqual(ids,[cid(2)])
  ids.length=0
  await assembleMeshes(meshes,read,source,null,'full')
  assert.deepEqual(ids,[cid(1),cid(2)])
})
