// Minimal reader for the mesh-bearing tail of local binary CS II prefab files.
// It never runs a serializer or follows object references outside this record.
// Only read the named types/fields below, with explicit bounds and typed tags.
const tag=name=>Buffer.from(name,'utf16le')
const fq=name=>'Game.Prefabs.'+name+', Game'
const check=ok=>{if(!ok)throw Error('Unsupported prefab mesh fields')}

export function binaryPrefab(data){
  let at=0
  function expect(value){check(data[at++]===value)}
  function uint(){
    const v=data.readUInt32LE(at)
    at+=4
    return v
  }
  function string(){
    expect(1)
    const length=uint()
    check(length<=512&&at+length*2<=data.length)
    const s=data.toString('utf16le',at,at+length*2)
    at+=length*2
    return s
  }
  function field(code,name){
    expect(code)
    check(string()===name)
  }
  function seek(code,name){
    const pos=data.lastIndexOf(tag(name))
    check(pos>=at+6&&data.indexOf(tag(name),at)===pos)
    at=pos-6
    field(code,name)
  }
  // 47 introduces a type, 48 reuses a type defined earlier in the file.
  function type(wanted){
    const t=data[at++]
    check(t===47||t===48)
    const id=uint()
    if(t===47){
      const name=string()
      if(wanted)check(name===wanted)
      return name
    }
    if(wanted){
      const marker=Buffer.alloc(10)
      marker[0]=47
      marker.writeUInt32LE(id,1)
      marker[5]=1
      marker.writeUInt32LE(wanted.length,6)
      const pos=data.indexOf(Buffer.concat([marker,tag(wanted)]))
      check(pos>=0&&pos<at)
    }
  }
  function array(name,wanted,limit){
    field(1,name)
    type(wanted)
    uint() // object identifier
    expect(6)
    const count=uint()
    check(uint()===0&&count<=limit)
    return count
  }
  function number(name){
    field(31,name)
    const n=data.readFloatLE(at)
    at+=4
    check(Number.isFinite(n))
    return n
  }
  function vector(name,rotation=false){
    field(3,name)
    type()
    if(rotation){field(3,'value');type()}
    const v={x:number('x'),y:number('y'),z:number('z')}
    if(rotation){v.w=number('w');expect(5)}
    expect(5)
    return rotation?{value:v}:v
  }
  function cid(){
    const s=string()
    check(/^CID:[a-f\d]{32}$/i.test(s))
    return 'CID:'+s.slice(4).toLowerCase()
  }
  expect(2)
  const $type=type()
  check($type===fq('BuildingPrefab')||$type===fq('RenderPrefab'))
  uint()
  field(39,'name')
  const name=string()
  field(43,'active')
  expect(1)
  const root={$type,name,active:true}
  if($type===fq('BuildingPrefab')){
    const offset=data.lastIndexOf(tag('m_Meshes'))
    check(offset>at+6&&data.indexOf(tag('m_Meshes'),at)===offset)
    at=offset-6
    const count=array('m_Meshes',fq('ObjectMeshInfo[]'),32)
    const meshes=[]
    for(let i=0;i<count;i++){
      expect(2);type(fq('ObjectMeshInfo'));uint()
      field(50,'m_Mesh')
      const m_Mesh=string()
      check(/^CID:[a-f\d]{32}$/i.test(m_Mesh)||/^UnityGUID:[a-f\d]{32}$/.test(m_Mesh))
      const m_Position=vector('m_Position'),m_Rotation=vector('m_Rotation',true)
      field(29,'m_RequireState')
      const lo=uint(),hi=uint()
      expect(5)
      meshes.push({m_Mesh,m_Position,m_Rotation,m_RequireState:lo||hi})
    }
    expect(7);expect(5)
    field(43,'m_Circular')
    check(data[at++]<=1)
    field(29,'m_AccessType')
    uint();uint()
    field(23,'m_LotWidth');uint()
    field(23,'m_LotDepth');uint()
    expect(5)
    check(at===data.length)
    return {...root,m_Meshes:{$rcontent:meshes}}
  }
  const componentStart=at
  const lods=[]
  try{
    const offset=data.indexOf(tag('m_LodMeshes'),at)
    check(offset>at+6&&offset===data.lastIndexOf(tag('m_LodMeshes')))
    at=offset-6
    const count=array('m_LodMeshes',fq('RenderPrefab[]'),4)
    for(let i=0;i<count;i++){
      expect(51);lods.push(cid())
    }
    expect(7);expect(5)
  }catch{lods.length=0}
  at=componentStart
  seek(50,'m_GeometryAsset')
  const m_GeometryAsset=cid()
  // Surface references are optional. An unrecognized material format must
  // never invalidate positions or cause missing buildings in a large study.
  const surfaceStart=at
  const surfaces=[]
  try{
    const count=array('m_SurfaceAssets',null,32)
    for(let i=0;i<count;i++){
      expect(51)
      surfaces.push(cid())
    }
    expect(7);expect(5)
  }catch{surfaces.length=0}
  at=surfaceStart
  seek(43,'m_IsImpostor')
  expect(0)
  return {...root,lods,m_GeometryAsset,m_SurfaceAssets:{$rcontent:surfaces},m_IsImpostor:false}
}
