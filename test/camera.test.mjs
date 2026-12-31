import test from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {modelKey,modelInfo} from '../src/building-model.mjs'
import {projection} from '../web/projection.mjs'
import {prepareNetwork} from '../web/network.mjs'

// The HTTP server exposes this small set of shared modules at the web root.
const hooks=registerHooks({resolve(specifier,context,next){
  if(/^\/(spatial|transit|asset-pin|scene|building-model|composition|lot-fit)\.mjs$/.test(specifier))
    return next(new URL('../src'+specifier,import.meta.url).href,context)
  return next(specifier,context)
}})
const {modelQueue,pinScene,flatModels}=await import('../web/camera.mjs')
const {baseMesh,terrainMesh,massMesh,planMesh,visiblePlans}=await import('../web/city-mesh.mjs')
hooks.deregister()

const ref={packageId:'demo',version:'1',assetId:'a',assetName:'Shop',lotCells:{width:2,depth:2}}
const flush=()=>new Promise(resolve=>setImmediate(resolve))
function fixture(){
  let draws=0
  const requests=[]
  const q=modelQueue(()=>draws++,r=>new Promise((resolve,reject)=>requests.push({r,resolve,reject})))
  return {...q,requests,get draws(){return draws}}
}

test('reshuffling skips obsolete reads and prioritizes the active frontage within two slots',async()=>{
  const q=fixture()
  const [a,b,c,d,e]='abcde'.split('').map(assetId=>({...ref,assetId}))
  q.sync([a,{...a},b,c,d])
  assert.deepEqual(q.requests.map(job=>job.r),[a,b])
  q.sync([e,d,b])
  q.requests[0].resolve('obsolete')
  await flush()
  assert.equal(q.draws,0)
  assert.equal(q.requests[2].r,e)
  q.requests[1].reject(Error('unavailable'))
  await flush()
  assert.equal(q.models.get(modelKey(b)),null)
  assert.equal(q.requests[3].r,d)
  q.requests[2].resolve('new')
  q.requests[3].resolve('visible')
  await flush()
  q.sync([d,e,b])
  assert.equal(q.requests.length,4)
  assert.equal(q.draws,3)
  assert.equal(q.models.get(modelKey(e)),'new')
  assert.equal(q.models.size,3)
})

test('refresh holds the last 3D mesh only until its own verified replacement is ready',async()=>{
  const q=fixture(),b={...ref,assetId:'b'},key=modelKey(ref),other=modelKey(b)
  q.sync([ref,b])
  q.requests[0].resolve('old');q.requests[1].resolve('other')
  await flush()
  q.refresh()
  q.sync([ref,b])
  assert.equal(q.models.size,0)
  assert.equal(q.display.get(key),'old')
  assert.equal(q.display.get(other),'other')
  q.requests[2].resolve('new')
  await flush()
  assert.equal(q.display.get(key),'new')
  assert.equal(q.display.get(other),'other')
  q.requests[3].resolve(null)
  await flush()
  assert.equal(q.display.get(other),null)
  q.refresh()
  q.sync([{...ref,version:'2'}])
  assert.equal(q.display.get(key),undefined)
  assert.equal(q.display.get(modelKey({...ref,version:'2'})),undefined)
  q.clear()
  q.requests[4].resolve('obsolete')
  await flush()
  assert.equal(q.models.size,0)
})

test('a transient refresh error keeps the last mesh visible and frees the slot for another lot',async t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  const q=fixture(),key=modelKey(ref),b={...ref,assetId:'b'},c={...ref,assetId:'c'}
  q.sync([ref])
  q.requests[0].resolve('original')
  await flush()
  q.refresh()
  q.sync([ref,b,c])
  q.requests[1].reject(Error('interrupted read'))
  await flush()
  assert.equal(q.requests[3].r,c)
  assert.equal(q.display.get(key),'original')
  assert.equal(q.models.has(key),false)
  assert.equal(q.draws,1)
  q.sync([ref,b,c])
  t.mock.timers.tick(500)
  assert.equal(q.requests.length,4)
  q.requests[2].resolve('neighbor')
  await flush()
  assert.equal(q.requests[4].r,ref)
  q.requests[4].resolve('replacement')
  q.requests[3].resolve('other')
  await flush()
  assert.equal(q.display.get(key),'replacement')
  assert.equal(q.models.get(key),'replacement')
})

test('refresh retries end after a second error or a change of view, version or generation',async t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  for(const action of ['fail','clear','switch','refresh']){
    const q=fixture(),key=modelKey(ref)
    q.sync([ref])
    q.requests[0].resolve('old')
    await flush()
    q.refresh()
    q.sync([ref])
    q.requests[1].reject(Error('interrupted read'))
    await flush()
    q.sync([ref])
    assert.equal(q.requests.length,2)
    if(action==='clear')q.clear()
    if(action==='switch')q.sync([{...ref,version:'2'}])
    if(action==='refresh')q.refresh()
    t.mock.timers.tick(500)
    if(action==='fail'){
      q.requests[2].reject(Error('still unavailable'))
      await flush()
      q.sync([ref])
      assert.equal(q.display.get(key),null)
    }
    t.mock.timers.tick(1000)
    assert.equal(q.requests.length,action==='fail'||action==='switch'?3:2)
  }
})

test('repeated playset checks cannot bring back an obsolete detailed model',async()=>{
  const q=fixture(),key=modelKey(ref),full='full:'+key
  q.sync([ref],ref)
  q.requests[0].resolve('area')
  await flush()
  q.sync([ref],ref)
  q.requests[1].resolve('detail')
  await flush()
  q.refresh()
  q.sync([ref],ref)
  assert.equal(q.display.get(full),'detail')
  q.refresh()
  q.sync([ref],ref)
  q.requests[2].resolve('obsolete')
  await flush()
  assert.equal(q.display.get(key),'area')
  assert.equal(q.display.get(full),'detail')
  q.requests[3].resolve(null)
  await flush()
  assert.equal(q.display.get(key),null)
  assert.equal(q.display.get(full),undefined)
})

test('one selection upgrades within the shared queue and discards obsolete full models',async()=>{
  const jobs=[],b={...ref,assetId:'b'}
  const queue=modelQueue(()=>{},(r,detail)=>new Promise(resolve=>jobs.push({r,detail,resolve})))
  queue.sync([ref,b],ref)
  assert.deepEqual(jobs.map(j=>j.detail),['area','area'])
  jobs[0].resolve('preview')
  await flush()
  queue.sync([ref,b],ref)
  assert.equal(jobs[2].detail,'full')
  jobs[1].resolve('second')
  await flush()
  queue.sync([ref,b],b)
  jobs[2].resolve('obsolete')
  jobs[3].resolve('inspected')
  await flush()
  assert.equal(queue.models.get(modelKey(ref)),'preview')
  assert.equal(queue.models.get('full:'+modelKey(b)),'inspected')
  assert.equal(queue.models.has('full:'+modelKey(ref)),false)
  queue.sync([ref,b])
  assert.equal(queue.models.size,2)
})

test('an old response cannot replace a new package version or a reopened preview',async()=>{
  const q=fixture(),next={...ref,version:'2'}
  q.sync([ref])
  q.sync([next])
  q.requests[1].resolve('current')
  q.requests[0].resolve('old')
  await flush()
  assert.equal(q.models.get(modelKey(next)),'current')
  assert.equal(q.models.size,1)
  assert.equal(q.draws,1)
  const resized={...next,lotCells:{width:2,depth:4}}
  q.sync([resized])
  q.clear()
  q.sync([resized])
  q.requests[2].resolve('closed')
  await flush()
  assert.equal(q.models.size,0)
  assert.equal(q.requests[3].r,resized)
  q.requests[3].resolve('reopened')
  await flush()
  assert.equal(q.models.get(modelKey(resized)),'reopened')
  q.clear()
  assert.equal(q.models.size,0)
})

const lot={assetId:'a',outline:[[-8,-8],[8,-8],[8,8],[-8,8]],center:[0,0],spanM:16,depthM:16}
test('plan view prioritizes visible streets, shares footprints and drops stale versions',()=>{
  const make=(assetId,x,selected=false)=>({...lot,selected,outline:lot.outline.map(([u,v])=>[u+x,v+50]),
    item:{assetRef:{...ref,assetId}}})
  const a=make('a',40),b=make('b',80),picked=make('p',90,true)
  const report={lots:[a,b]},other={lots:[make('a',10),make('c',50),picked,make('d',125,true)]}
  const block={zones:[{row:other},{row:report}],report}
  const models=new Map()
  const sync=limit=>flatModels(block,models,p=>p,100,100,limit).map(r=>r.assetId)
  assert.deepEqual(sync(2),['p','a'])
  assert.deepEqual(sync(),['p','a','b','c'])
  const mask={percent:60},key=modelKey(ref)
  models.set(key,{mask})
  models.set(modelKey(picked.item.assetRef),null)
  assert.deepEqual(sync(2),['b','c'])
  assert.equal(block.roofs.get(key),mask)
  models.clear()
  assert.deepEqual(sync(),['b','c'])
  assert.equal(block.roofs.get(key),mask)
  a.item.assetRef.version='2'
  block.zones.pop()
  block.zones[0]={row:report}
  assert.deepEqual(sync(),['a','b'])
  assert.equal(block.roofs.has(key),false)
  block.drawing='polygon'
  assert.deepEqual(sync(),[])
})
const fit={adjusted:true,outline:[[-8,-8],[8,-8],[5,8],[-8,8]]}
const entry={base:0,lot,fit,i:0,zi:0}
const model={building:{name:'Shop',lotCells:ref.lotCells},parts:[{
  positions:Float32Array.of(-8,10,8,8,10,8,8,10,-8,-8,10,-8),
  indices:Uint32Array.of(0,1,2,0,2,3)
}]}
model.info=modelInfo(model)
test('both the fitted mesh and the temporary volume use their visible faces for selection',()=>{
  for(const shape of [undefined,model]){
    const {surfaces}=massMesh([{...entry,model:shape}])
    const visible={surface:surfaces[0]}
    assert.ok(visible.surface.xyz.length>0)
    for(const perspective of [true,false]){
      const v=projection({x:0,y:0,h:0,z:5,yaw:32,tilt:0,perspective,width:500,height:500},()=>0)
      assert.equal(v.pick(v.screen([0,0]),[visible]),visible)
      assert.equal(v.pick(v.screen([7,7]),[visible]),null)
      assert.equal(v.pick(v.screen([7,-6]),[visible]),visible)
    }
  }
})

const raster={width:2,height:2,scale:1}
const city={bounds:{minX:-150,maxX:150,minZ:-150,maxZ:150},seaLevel:0,terrain:raster,water:raster,
  heights:[3,3,3,3],depths:[0,0,0,0]}
const vertices=data=>Array.from({length:data.length/6},(_,i)=>data[i*6])
test('a visible tower facade keeps its model even when neither roof nor foundation is on screen',()=>{
  const ground=()=>0
  const tall={...model,info:{...model.info,heightM:240}}
  for(const perspective of [true,false])for(const yaw of [0,32,129])for(const tilt of [49,73]){
    const v={x:0,y:0,h:0,z:5,yaw,tilt,perspective,width:500,height:500}
    Object.assign(v,projection(v,ground))
    const point=v.at([250,perspective?950:720],0)
    const pin={id:'tower',kind:'pin',status:'review',assetRef:ref,points:[point]}
    const s={city:{buildingModels:true},plan:{features:[pin]},opacity:1,layers:{review:true}}
    assert.ok(v.screen(point,0)[1]>700)
    assert.ok(!v.inFront(point,240)||v.screen(point,240)[1]<0)
    const key=modelKey(ref)
    assert.equal(pinScene(s,v,new Map([[key,tall]]),ground).length,1)
    assert.equal(pinScene(s,v,new Map([[key,model]]),ground).length,0)
    s.selection=pin.id
    const models=new Map([[key,tall],['full:'+key,model]])
    assert.equal(pinScene(s,v,models,ground)[0].model,model)
    pin.assetRef={...ref,assetName:'Downtown 65 floors'}
    assert.equal(pinScene(s,v,new Map(),ground).length,1)
    pin.points=[v.at([1800,250],0)]
    assert.equal(pinScene(s,v,new Map(),ground).length,0)
  }
})

test('reviewed lots retain their oriented model, direct hit target and fallback across projections',()=>{
  const a={...ref,frontageOffsetM:[[8,-8],[8,8]]}
  const pin={id:'a',kind:'pin',status:'review',assetRef:a,points:[[16,0]]}
  const moved={...pin,points:[[-20,4]]}
  const near={...pin,id:'b',points:[[0,0]]},far={...pin,id:'c',points:[[1000,1000]]}
  const s={city:{...city,buildingModels:true},plan:{features:[near,pin,far]},opacity:1,selection:'a',layers:{review:true}}
  const models=new Map([[modelKey(a),model]])
  for(const perspective of [true,false]){
    const v={x:0,y:0,h:3,z:5,yaw:32,tilt:28,perspective,width:500,height:500}
    const ground=()=>3
    Object.assign(v,projection(v,ground))
    const scene=(opts,limit)=>pinScene(s,v,models,ground,opts,limit)
    assert.equal(scene().length,2)
    assert.equal(scene({showInk:false}).length,0)
    assert.equal(scene({},1)[0].lot.item,pin)
    assert.deepEqual(scene({solo:true})[0].outline[0],[24,-8])
    s.buffer=moved
    const [item]=scene({solo:true})
    assert.equal(item.lot.item,moved)
    assert.equal(item.model,model)
    assert.deepEqual(item.outline[0],[-12,-4])
    item.surface=massMesh([item]).surfaces[0]
    assert.equal(v.pick(v.screen(item.lot.center,item.top),[item]),item)
    assert.equal(planMesh(s,5,{editOnly:true,modeled:new Set(['a'])}).length,0)
    assert.ok(planMesh(s,5,{editOnly:true,modeled:new Set()}).length)
    s.buffer=null
    assert.equal(pinScene(s,v,new Map(),ground,{solo:true})[0].model,undefined)
    assert.equal(pinScene({...s,layers:{review:false}},v,models,ground).length,0)
  }
})
test('near terrain is sub-metre and stitched rings cover the map without an enormous full-resolution mesh',()=>{
  const bounds={minX:-7168,maxX:7168,minZ:-7168,maxZ:7168}
  for(const [x,y] of [[0,0],[7160,-7090]]){
    const grid=terrainMesh(bounds,x,y,.4)
    assert.ok(grid.byteLength<8*1024*1024)
    let area=0,detail=false
    for(let i=0;i<grid.length;i+=6){
      const a=grid[i],b=grid[i+1],c=grid[i+2],d=grid[i+3],u=grid[i+4],v=grid[i+5]
      const twice=(c-a)*(v-b)-(d-b)*(u-a)
      assert.ok(twice>=-.001)
      area+=twice/2
      if(a===x&&b===y&&c>a&&c-a<.401)detail=true
    }
    assert.ok(detail)
    assert.ok(Math.abs(area-14336**2)<1)
  }
})
test('fallback volumes draw separately from annotations and study colors survive reordering',()=>{
  const pin={id:'a',kind:'pin',status:'draft',points:[[0,0]],assetRef:ref}
  const marker={id:'b',kind:'pin',status:'draft',points:[[80,0]]}
  const s={city,plan:{features:[pin,marker]},layers:{draft:true}}
  const buildings=planMesh(s,1,{buildingPass:true})
  const ink=planMesh(s,1,{buildingPass:false})
  assert.ok(buildings.length&&ink.length)
  assert.ok(Math.max(...vertices(buildings))<=8)
  assert.ok(Math.min(...vertices(ink))>70)
  assert.equal(planMesh(s,1,{buildingPass:true,modeled:new Set(['a'])}).length,0)
  assert.deepEqual(ink,planMesh(s,1,{buildingPass:false,modeled:new Set(['a'])}))
  const wall={...model,parts:[{positions:Float32Array.of(-8,0,8,8,0,8,8,10,8),indices:Uint32Array.of(0,1,2)}]}
  const drawing=i=>massMesh([{...entry,model:wall,i}]).vertices
  assert.deepEqual(drawing(1),drawing(3))
})
test('moving a saved building draws only its live preview and cancelling brings the original back',()=>{
  const pin={id:'a',kind:'pin',status:'draft',points:[[0,0]],assetRef:ref}
  const s={city,plan:{features:[pin]},selection:pin.id,layers:{draft:true},buffer:{...pin,points:[[80,0]]}}
  const edit={editOnly:true}
  assert.equal(planMesh(s,1).length,0)
  assert.equal(Math.min(...vertices(planMesh(s,1,edit))),72)
  assert.equal(planMesh(s,1,{...edit,showInk:false}).length,0)
  assert.equal(planMesh({...s,layers:{draft:true,buildings:false}},1,edit).length,0)
  s.buffer=null
  assert.equal(planMesh(s,1,edit).length,0)
  assert.equal(Math.min(...vertices(planMesh(s,1))),-8)
})
test('the same hidden plans stay out of the mesh, service overlay and 3D selection',()=>{
  const pin={id:'a',kind:'pin',status:'draft',points:[[0,0]]}
  const features=[pin,{...pin,id:'b',assetRef:ref},{...pin,id:'c',service:'health'},
    {...pin,id:'d',author:'legacy'},{...pin,id:'e',status:'archived'}]
  const s={city,plan:{features},layers:{draft:true,facilities:true,buildings:false,svc_health:false},selection:'c'}
  assert.deepEqual(visiblePlans(s),[pin])
  assert.equal(planMesh(s,1,{solo:true}).length,0)
  assert.deepEqual(visiblePlans(s,{showInk:false}),[])
  s.layers.svc_health=true
  assert.deepEqual(visiblePlans(s,{solo:true}),[features[2]])
  assert.ok(planMesh(s,1,{solo:true}).length>0)
})
test('planned bridges reach both banks at each zoom level, even across short spans',()=>{
  for(const z of [.02,.25,1,5])for(const length of [3,40,80,120]){
    const f={id:'b',kind:'road',status:'draft',mode:'bridge',cubics:[[[0,0],[length/3,0],[2*length/3,0],[length,0]]]}
    const state={city,layers:{draft:true},plan:{features:[f]}}
    const xs=vertices(planMesh(state,z))
    assert.equal(Math.min(...xs),0)
    assert.equal(Math.max(...xs),length)
    assert.equal(planMesh(state,z,{showInk:false}).length,0)
    if(z===1&&length===40)assert.ok(xs.some(x=>x>0&&x<length))
  }
})

test('shared road nodes cover the saved gap in the terrain mesh without editing the snap curves',()=>{
  const edge=(x,end,nodes)=>({kind:'roads',nodes,pts:[0,1/3,2/3,1].flatMap(t=>[x+t*(end-x),4,0])})
  const edges=[edge(-80,-15,[1,2]),edge(15,80,[2,3])]
  const before=structuredClone(edges)
  const net=prepareNetwork(edges)
  const box=[-100,-100,100,100]
  for(const step of [4,32]){
    const {surfaces,decks}=baseMesh({city,layers:{roads:true}},net,box,step)
    assert.equal(decks.get(edges[0]).length,2)
    assert.equal(decks.get(edges[0])[0][0][2],4.55)
    assert.ok(vertices(surfaces).some(x=>Math.abs(x)<1))
    assert.equal(baseMesh({city,layers:{roads:false}},net,box,step).surfaces.length,0)
  }
  assert.deepEqual(edges,before)
})
