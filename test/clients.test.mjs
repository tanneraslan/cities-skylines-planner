import {worldGuide} from '../src/world-guide.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,readdirSync} from 'node:fs'
import {createSession} from '../src/session.mjs'
import {buildScene,filterScene,projectToImage} from '../src/scene.mjs'
import {areaAnchor,drawPath} from '../web/canvas.mjs'

const bounds={minX:20,maxX:220,minZ:-60,maxZ:40}
const city={id:'current',cityName:'Sample',bounds,terrain:{width:2,height:1},water:{width:1,height:1}}
const pin={name:'Station',snapshot:'current',kind:'pin',points:[[70,5]],status:'accepted',id:'private',note:'private'}
const curve=[[20,0],[50,20],[100,25],[120,12]]
const plan={snapshot:city.id,city:city.cityName,revision:5,features:[pin]}
test('portable scene includes only accepted display fields in painter order',()=>{
  const features=[pin,...['draft','review','declined','archived'].map(status=>({...pin,name:'private',status})),
    {...pin,kind:'rail',snapshot:'old',cubics:[curve],analysis:{details:'private'},snaps:['private']},
    {...pin,kind:'area',points:[[35,4],[40,8],[45,9]]},
    {...pin,kind:'transit',points:[[22,0],[33,7]],transport:{color:'#116699',stops:[{name:'private',index:1}]}}]
  const source=structuredClone(features)
  const scene=buildScene(city,{...plan,features})
  assert.deepEqual(scene.features.map(f=>f.kind),['area','rail','transit','pin'])
  assert.equal(scene.features[1].older,true)
  assert.deepEqual(scene.features[1].cubics,[curve])
  assert.deepEqual(scene.features[2].transport.stops,[{index:1}])
  assert.doesNotMatch(JSON.stringify(scene),/private|"(analysis|snaps|sourceId|note)":/)
  assert.equal(filterScene(scene,{pin:false}).features.length,3)
  assert.ok(filterScene(scene,{},false).features.every(f=>!('name' in f)))
  assert.equal(scene.features.at(-1).name,pin.name)
  assert.deepEqual(features,source)
  assert.throws(()=>buildScene(city,{...plan,snapshot:'other'}),/changed/)
  assert.throws(()=>filterScene({format:'city-guide/99'}),/format/)
})
test('north-up projection handles non-square, off-centre maps and corners',()=>{
  const project=projectToImage(bounds,800,600)
  assert.deepEqual(project([20,-40]),[0,0])
  assert.deepEqual(project([220,60]),[800,600])
  assert.deepEqual(project([120,10]),[400,300])
  assert.throws(()=>projectToImage({...bounds,minX:220},8),/bounds/)
})
test('paths use the same control points for editor and guide and keep area labels inside a U',t=>{
  const commands=[]
  const prior=globalThis.Path2D
  t.after(()=>{if(prior)globalThis.Path2D=prior;else delete globalThis.Path2D})
  globalThis.Path2D=class{moveTo(...p){commands.push(p)}bezierCurveTo(...p){commands.push(p)}}
  drawPath({cubics:[curve]},q=>q)
  assert.deepEqual(commands,[curve[0],curve.slice(1).flat()])
  const [x,y]=areaAnchor([[0,0],[10,0],[10,10],[8,10],[8,2],[2,2],[2,10],[0,10]])
  assert.ok(x<=2||x>=8||y<=2)
})

// A second, entirely in-memory port exercises the same code as the browser.
function memory(overrides={}){
  const calls=[]
  const values={city,plan,scene:buildScene(city,plan),network:[],terrain:new Uint16Array([10,20]),water:new Float32Array([0]),...overrides}
  async function request(path){
    calls.push(path)
    const [key]=path.split('?')
    assert.ok(Object.hasOwn(values,key),'Unexpected request '+path)
    return structuredClone(values[key])
  }
  return {calls,request}
}
test('guide and editor load identical terrain through the same client with different access',async()=>{
  const port=memory(),guide=createSession(port.request,{guide:true})
  const loaded=await guide.open()
  assert.equal(guide.commit,undefined)
  assert.equal(guide.pauseWatch,undefined)
  assert.equal(loaded.plan.format,'city-guide/1')
  assert.deepEqual(port.calls,['city','network?id=current','terrain?id=current','water?id=current','scene'])
  const full=await createSession(port.request).open()
  assert.equal(full.plan.features[0].note,'private')
  assert.deepEqual(full.city,loaded.city)
  assert.deepEqual(full.views,loaded.views)
})
test('unpainted streets keep their saved grid in the editor, without extra guide requests',async()=>{
  const zoning={count:0,zones:[],blocks:[],grid:[{pos:[80,10,0],direction:[0,1],size:[4,1],runs:[[0,0,4]]}]}
  const port=memory({city:{...city,zonedCells:0},zoning})
  const editor=await createSession(port.request).open()
  assert.deepEqual(editor.city.zoning,zoning)
  const guide=await createSession(port.request,{guide:true}).open()
  assert.equal(guide.city.zoning,null)
  assert.equal(port.calls.filter(s=>s==='zoning?id=current').length,1)
})
test('editor requests an explicit watch state without sending plan or city data',async()=>{
  const calls=[]
  const editor=createSession(async(path,body)=>{calls.push([path,body]);return body})
  assert.deepEqual(await editor.pauseWatch(true),{paused:true})
  assert.deepEqual(await editor.pauseWatch(false),{paused:false})
  assert.deepEqual(calls,[['watch',{paused:true}],['watch',{paused:false}]])
})
test('inconsistent save versions and truncated rasters are rejected',async()=>{
  const open=values=>createSession(memory(values).request,{guide:true}).open()
  await assert.rejects(open({scene:{...buildScene(city,plan),snapshot:'different'}}),/changed/)
  await assert.rejects(open({scene:{...buildScene(city,plan),bounds:{...bounds,minX:0}}}),/bounds/)
  await assert.rejects(open({water:new Float32Array(0)}),/Incomplete/)
})
test('session retries only safe optimistic edits and never replays an approval',async()=>{
  const action={op:'edit',id:pin.id}
  let head={...plan,revision:6},attempts=[]
  const client=createSession(async(path,payload)=>{
    if(path==='plan')return head
    attempts.push(payload.revision)
    if(payload.revision===5)throw Error('Map changed.')
    return {...head,revision:7}
  })
  assert.equal((await client.commit(plan,action)).revision,7)
  assert.deepEqual(attempts,[5,6])
  head={...head,features:[{...pin,name:'Changed'}]}
  await assert.rejects(client.commit(plan,action),/Another editor/)
  await assert.rejects(client.commit(plan,{op:'accept',id:pin.id}),/Map changed/)
  head={...head,snapshot:'another'}
  await assert.rejects(client.commit(plan,{op:'create'}),/snapshot/)
  assert.deepEqual(attempts,[5,6,5,5,5])
})
test('shared clients do not leak host dependencies and browser I/O stays in the adapter',()=>{
  for(const file of ['session','scene','world-guide']){
    const code=readFileSync(new URL('../src/'+file+'.mjs',import.meta.url),'utf8')
    assert.doesNotMatch(code,/node:|\b(window|document|fetch|localStorage|navigator|electron)\b/)
  }
  const web=new URL('../web/',import.meta.url)
  for(const file of readdirSync(web).filter(name=>name.endsWith('.mjs')&&name!=='host.mjs')){
    const code=readFileSync(new URL(file,web),'utf8')
    assert.doesNotMatch(code,/\bfetch\(|\blocalStorage\b|navigator\.clipboard|URL\.createObjectURL|node:/,file)
  }
})

const terrain={...city,terrain:{...city.terrain,scale:1},heights:new Uint16Array([110,110])}
const straight=[[20,-10],[80,-10],[140,-10],[200,-10]]
const track={...pin,kind:'rail',cubics:[straight],mode:'bridge'}
function world(features){return worldGuide(terrain,buildScene(city,{...plan,features})).features}
test('game axes, transit stop indices and unknown deck elevations survive export',()=>{
  const transit={...pin,kind:'transit',points:[[20,-10],[80,20],[100,-15]],
    transport:{color:'#334455',stops:[{index:0},{index:2}]}}
  const [tunnel,line,bridge,point]=world([pin,track,transit,{...track,mode:'tunnel'}])
  assert.deepEqual(point.vertices,[[70,110,-5]])
  assert.deepEqual(line.stops,[0,2])
  assert.equal(line.color,'#334455')
  assert.deepEqual(line.vertices[2],[100,110,15])
  for(const route of [tunnel,bridge]){
    assert.equal(route.heightSource,'unknown')
    assert.ok(route.vertices.every(v=>v[1]===null))
    assert.deepEqual(route.vertices[0],[20,null,10])
    assert.deepEqual(route.vertices.at(-1),[200,null,10])
  }
})
test('designed XYZ export samples a vertical curve including off-grid transitions',()=>{
  const design={points:[{fraction:0,height:110},{fraction:.5,height:119,transition:22},{fraction:1,height:110}]}
  const [route]=world([{...track,design}])
  assert.equal(route.heightSource,'design')
  assert.equal(route.vertices[0][1],110)
  assert.equal(route.vertices.at(-1)[1],110)
  for(const [x,y] of [[99,117.9],[110,118.45],[121,117.9]]){
    assert.ok(route.vertices.some(p=>Math.abs(p[0]-x)<1e-7&&Math.abs(p[1]-y)<1e-7))
  }
  assert.ok(route.vertices.slice(1).every((v,i)=>v[0]-route.vertices[i][0]<=4.000001))
})
test('world conversion preserves a tight horizontal bend and rejects stale terrain',()=>{
  const [route]=world([{...track,cubics:[curve]}])
  assert.ok(route.vertices.length>25)
  assert.deepEqual(route.vertices.at(-1),[120,null,-12])
  assert.ok(route.vertices.some(v=>v[2]<-17))
  assert.throws(()=>worldGuide({...terrain,id:'resaved'},buildScene(city,plan)),/same map/)
})
