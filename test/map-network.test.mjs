import test from 'node:test'
import assert from 'node:assert/strict'
import {roadStyle,inkWidth,prepareNetwork} from '../web/network.mjs'

function line(nodes,[x,y,h=100],[u,v,k=h],prefab='Small Road',kind='roads'){
  const pts=[0,1/3,2/3,1].flatMap(t=>[x+(u-x)*t,h+(k-h)*t,-y+(y-v)*t])
  return {kind,nodes,pts,prefab}
}

test('the road key separates stock and custom highway widths at street and city scale',()=>{
  const styles=['Concrete Highway 1-lane','Highway Oneway - 2 lanes','Concrete Highway 5-lane'].map(prefab=>roadStyle({prefab}))
  assert.deepEqual(styles.map(s=>s.type),['ramp','freeway','freeway'])
  assert.ok(inkWidth(styles[0],.1)<inkWidth(styles[1],.1))
  assert.ok(inkWidth(styles[1],1)<inkWidth(styles[2],1))
  assert.equal(roadStyle({prefab:'Gravel Road'}).type,'dirt')
})
test('an 81 m shared-node gap gets a selectable display curve without moving the two originals',()=>{
  const a=line([1,2],[0,0],[0,95]),b=line([3,2],[1,260],[1,176])
  const before=structuredClone([a,b])
  const {joins}=prepareNetwork([a,b])
  assert.equal(joins.length,1)
  assert.deepEqual(joins[0].c[0],[0,95,100])
  assert.deepEqual(joins[0].c[3],[1,176,100])
  assert.equal(joins[0].edge,a)
  assert.deepEqual([a,b],before)
})
test('nearby stubs, unavailable nodes, tracks, stale IDs and separate decks stay separate',()=>{
  const a=line([1,2],[-40,0],[0,0])
  for(const b of [line([3,4],[.2,0],[90,0]),line([],[1,0],[2,0]),line([2,4],[.1,0,110],[100,0,110]),
    line([2,4],[200,0],[250,0]),line([2,4],[1,0],[5,0],'Train','rails')]){
    assert.equal(prepareNetwork([a,b]).joins.length,0)
  }
})
test('overlapping ramp tapers do not get a return loop',()=>{
  const {joins}=prepareNetwork([line([1,2],[0,0],[180,0]),line([2,3],[90,0],[245,0])])
  assert.equal(joins.length,0)
})
test('a cross street lands on the through avenue and leaves its width intact',()=>{
  const ave='Large Road Divided'
  const {joins}=prepareNetwork([line([1,2],[-70,0],[-26,0],ave),line([2,3],[20,0],[70,0],ave),
    line([4,2],[0,80],[0,10])])
  assert.equal(joins.length,2)
  assert.equal(joins[0].style.type,'avenue')
  assert.ok(Math.abs(joins[1].c.at(-1)[0])<.1)
  assert.ok(joins[1].c.at(-1)[1]===0)
})
test('use height at the crossing rather than segment order or mean grade',()=>{
  const ramp=line([1,2],[-100,0,90],[100,0,110])
  const rail=x=>line([3,4],[x,-40],[x,40],'Train','rails')
  const over=rail(-75),under=rail(75)
  const {crossings}=prepareNetwork([over,ramp,under,rail(0)])
  assert.ok(crossings.some(c=>c.top.edge===over&&c.bottom.edge===ramp))
  assert.ok(crossings.some(c=>c.top.edge===ramp&&c.bottom.edge===under))
  assert.ok(crossings.every(c=>Math.abs(c.p[0])>70))
})
test('custom bridges between matching approaches retain the surrounding symbol without renaming',()=>{
  const mod='b4a12f140-ba59-4d6d-80cd-5b848b6d640d'
  const raw=line([2,3],[20,0],[70,0],mod)
  const {parts}=prepareNetwork([line([1,2],[0,0],[20,0],'Medium Road'),raw,line([3,4],[70,0],[100,0],'Large Road'),
    line([3,5],[70,0],[70,100],'Small Road')])
  assert.equal(parts[1].style.type,'avenue')
  assert.equal(raw.prefab,mod)
})
test('a crossing directly on two interior samples has one shadow and always uses the top elevation',()=>{
  const raised=line([1,2],[-9,0,112],[9,0,112])
  const lower=line([3,4],[0,-9],[0,9])
  for(const edges of [[raised,lower],[lower,raised]]){
    const {crossings}=prepareNetwork(edges)
    assert.equal(crossings.length,1)
    assert.equal(crossings[0].p[2],112)
    assert.equal(crossings[0].top.edge,raised)
  }
})
