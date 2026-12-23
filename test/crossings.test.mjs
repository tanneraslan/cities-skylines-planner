import test from 'node:test'
import assert from 'node:assert/strict'
import { inspectCrossings } from '../src/crossings.mjs'
import { compileProfile } from '../src/geometry/profile.mjs'
import { measureChain } from '../src/geometry/curves.mjs'
import { lineCubics } from '../src/spatial.mjs'

const close=(a,b,tolerance=1e-6)=>assert.ok(Math.abs(a-b)<tolerance,a+' differs from '+b)
const city=(...network)=>({
  bounds:{minX:-200,maxX:200,minZ:-200,maxZ:200},network,
  terrain:{width:4,height:4,scale:1},heights:new Uint16Array(16).fill(100),
  water:{width:4,height:4,scale:1},depths:new Float32Array(16)
})
const flat=height=>({points:[{fraction:0,height},{fraction:1,height}]})
const saved=(x,h=100,y0=-50,y1=50)=>({
  kind:'roads',pts:[0,1/3,2/3,1].flatMap(t=>[x,h,-(y0+(y1-y0)*t)])
})
const route=(id,points,more={})=>({
  id,kind:'rail',mode:'ground',status:'accepted',cubics:lineCubics(points),...more
})
const focus=route('focus',[[-100,0],[100,0]],{status:'draft'})
const check=(data,features=[focus],options={})=>inspectCrossings(data,features,{focusId:'focus',...options})
const split=(x,node,h=100,y=0)=>[
  {...saved(x,h,-50,y),nodes:[node+1,node]},
  {...saved(x,h,y,50),nodes:[node,node+2]}
]

test('crosses immutable saved roads in station order with separate confidence states and a bounded page',()=>{
  const data=city(saved(15,97),saved(-40,100.4),saved(30,94))
  const before=structuredClone(data), result=check(data)
  assert.deepEqual(result.crossings.map(c=>[c.targetId,c.status]),[
    ['base-1','at-grade'],['base-0','insufficient'],['base-2','separated']
  ])
  close(result.crossings[0].distance,60)
  close(result.crossings[2].separation,6)
  const limited=check(data,[focus],{limit:2,clearance:2})
  assert.equal(limited.total,3)
  assert.equal(limited.crossings.length,2)
  assert.equal(limited.crossings[1].status,'separated')
  assert.deepEqual(data,before)
})

test('uses the saved cubic parameter even when plan-view controls are nonuniform and straight',()=>{
  // Plan south coordinate is 80t^3. South 10 therefore intersects at t=.5.
  const curve={kind:'rails',pts:[0,50,0, 0,50,0, 0,50,0, 0,130,-80]}
  const f=route('focus',[[-20,10],[20,10]],{design:flat(54)})
  const [hit]=check(city(curve),[f]).crossings
  close(hit.targetHeight,60)
  close(hit.designHeight,54)
  close(hit.separation,6)
  assert.match(hit.message,/below/)
})

test('uses station along a curved design, including the actual height on a vertical transition',()=>{
  const cubics=[[[0,0],[0,100],[100,100],[100,0]]]
  const design={points:[{fraction:0,height:100},{fraction:.5,height:110,transition:50},{fraction:1,height:100}]}
  const length=measureChain(cubics)
  const f={...focus,cubics,design,mode:'bridge'}
  const [hit]=check(city(saved(50,102,0,110)),[f]).crossings
  close(hit.point[0],50)
  close(hit.point[1],75)
  close(hit.distance,length/2)
  close(hit.designHeight,compileProfile(length,design).at(length/2).height)
  assert.ok(hit.designHeight<110)
})

test('uses accepted profiles, skips source and unaccepted alternatives, never invents a bridge deck',()=>{
  const f={...focus,sourceId:'original',mode:'bridge'}
  const target=route('planned',[[0,-50],[0,50]],{design:flat(104),kind:'road'})
  const other=[target,{...target,id:'original'},{...target,id:'review',status:'review'},{...target,id:'draft',status:'draft'}]
  const unknown=check(city(),[f,...other])
  assert.equal(unknown.total,1)
  assert.equal(unknown.crossings[0].status,'unknown')
  assert.equal(unknown.crossings[0].targetHeight,104)
  assert.equal(unknown.crossings[0].separation,null)
  const designed=check(city(),[{...f,design:flat(110)},...other])
  assert.equal(designed.crossings[0].status,'separated')
  const tunnel=check(city(),[focus,{...target,mode:'tunnel',design:null}])
  assert.equal(tunnel.crossings[0].targetHeight,null)
  const wet=city(saved(0))
  wet.depths.fill(3)
  assert.equal(check(wet).crossings[0].designHeight,null)
})

test('keeps one internal knot crossing, skips endpoints, tangencies and parallel overlap',()=>{
  const f=route('focus',[[-100,0],[0,0],[100,0]])
  const knot=route('knot',[[0,-100],[0,0],[0,100]])
  const touch=route('touch',[[-30,-40],[0,0],[50,-20]])
  const overlap=route('parallel',[[-20,0],[70,0]])
  const data=city(saved(-100),saved(100),saved(20,100,0,50),saved(40,100,-50,0))
  const result=check(data,[f,knot,touch,overlap])
  assert.equal(result.total,1)
  assert.equal(result.crossings[0].targetId,'knot')
  assert.equal(result.crossings[0].status,'at-grade')
})

test('retains multiple crossings of one saved target and fails clearly on invalid options',()=>{
  const f=route('focus',[[-100,-30],[90,-30],[90,30],[-100,30]])
  const result=check(city(saved(0)),[f])
  assert.equal(result.total,2)
  close(result.crossings[0].distance,100)
  close(result.crossings[1].distance,340)
  assert.throws(()=>check(city(),[]),/Select/)
  assert.throws(()=>check(city(),[f],{clearance:NaN}),/clearance/)
  assert.throws(()=>check(city(),[f],{limit:0}),/limit/)
})

test('split saved edge at a focus knot yields one crossing and preserves the original wire fields',()=>{
  const f=route('focus',[[-100,0],[0,0],[100,0]],{mode:'bridge',design:flat(110)})
  // Reverse the second arm to meet at its end, and make the first edge sloped.
  const [a,b]=split(0,24,103)
  a.pts[1]=95
  b.pts=saved(0,103,50,0).pts
  b.nodes.reverse()
  const data=city(a,b),before=structuredClone(data)
  const result=check(data,[f])
  assert.equal(result.total,1)
  const [crossing]=result.crossings
  assert.deepEqual(Object.keys(crossing).sort(),
    ['designHeight','distance','message','point','separation','status','targetHeight','targetId'])
  assert.equal(crossing.targetId,'base-0')
  close(crossing.distance,100)
  close(crossing.point[0],0)
  close(crossing.point[1],0)
  close(crossing.targetHeight,103)
  close(crossing.separation,7)
  assert.equal(crossing.status,'separated')
  assert.deepEqual(data,before)
})

test('preserves crossings just inside the saved node margin even when the continuation lies outside the focus box',()=>{
  for(const offset of [-.08,-.02,.02,.08]) {
    const {total,crossings:[hit]}=check(city(...split(9,50,97,offset)))
    assert.equal(total,1)
    assert.equal(hit.status,'insufficient')
    assert.equal(hit.targetId,offset>0?'base-0':'base-1')
    close(hit.distance,109)
  }
})

test('a multi-arm node counts once per visit, while coincident independent nodes and kinds remain separate',()=>{
  const f=route('focus',[[-100,0],[100,0],[100,30],[-100,30],[-100,0],[100,0]])
  const fan={...saved(0,100,0,60),nodes:[20,99]}
  for(let i=0;i<4;i++)fan.pts[i*3]=10*i
  const a=split(0,20),b=split(0,40,106),rail=split(0,20,103).map(e=>({...e,kind:'rails'}))
  const data=city(...a,fan,...b,...rail)
  const {total,crossings}=check(data,[f])
  // Two visits at the shared nodes, and four distinct interior hits on the return leg.
  assert.equal(total,10)
  const first=crossings.filter(c=>Math.abs(c.distance-100)<1e-6)
  const second=crossings.filter(c=>Math.abs(c.distance-560)<1e-6)
  assert.deepEqual(first.map(c=>c.targetId),['base-0','base-3','base-5'])
  assert.deepEqual(second.map(c=>c.targetId),first.map(c=>c.targetId))
  assert.deepEqual(first.map(c=>c.status),['at-grade','separated','insufficient'])
  assert.deepEqual(check(data,[f],{limit:1}),{total,crossings:[first[0]]})
})

test('terminals, intended focus connections and incompatible saved arm pairs do not become crossings',()=>{
  assert.equal(check(city(...split(-100,1),...split(100,6))).total,0)
  const [a,b]=split(0,40)
  for(const other of [
    {...b,nodes:[60,61]},
    {...b,nodes:[]},
    {...b,kind:'rails'},
    {...b,pts:saved(0,106,0,50).pts},
    {...b,pts:saved(0.2,100,0,50).pts},
    {...b,pts:saved(0,100,0,-50).pts},
    {...b,pts:lineCubics([[0,0],[70,0]])[0].flatMap(([x,y])=>[x,100,-y])}
  ]) assert.equal(check(city(a,other)).total,0)
  const plannedA=route('one',[[0,-50],[0,0]])
  const plannedB=route('two',[[0,0],[0,50]])
  assert.equal(check(city(),[focus,plannedA,plannedB]).total,0)
})

test('coincident split deck pairs sharing an inconsistent node ID keep separate height reports',()=>{
  const result=check(city(...split(15,10,102),...split(15,10,110)))
  assert.equal(result.total,2)
  assert.deepEqual(result.crossings.map(c=>[c.targetId,c.status]),[['base-0','insufficient'],['base-2','separated']])
})
