import test from 'node:test'
import assert from 'node:assert/strict'
import {boundaryGesture,boundaryProblem,boundaryReading,draftHandlers,draftSurface,mapHint} from '../web/lot-drawing.mjs'

const block=[[0,0],[100,0],[100,100],[0,100]]
const courtyard=[[100,0],[100,100],[70,100],[70,30],[30,30],[30,100],[0,100],[0,0]]
const map={screen:p=>p,world:p=>p,redraw(){}}

test('3D lot drawing repaints only the sketch and preserves it in map captures',t=>{
  const queue=new Map()
  let token=0,scene=0,frames=0,removed=false,active=true,drawn
  const layer={setAttribute(){},getContext(){return {resetTransform(){},clearRect(){}}},remove(){removed=true}}
  const canvas={width:1440,height:900,ownerDocument:{createElement:()=>layer},after(el){assert.equal(el,layer)}}
  const prior=Object.getOwnPropertyDescriptors(globalThis)
  for(const [name,fn] of Object.entries({
    requestAnimationFrame:cb=>{queue.set(++token,cb);return token},
    cancelAnimationFrame:id=>queue.delete(id)
  })){
    globalThis[name]=fn
    t.after(()=>{if(prior[name])Object.defineProperty(globalThis,name,prior[name]);else delete globalThis[name]})
  }
  const model={draft:[],drawing:'polygon'}
  const redraw=()=>scene++
  const surface=draftSurface(canvas,()=>active,()=>{drawn=model.cursor;frames++},redraw)
  const handlers=draftHandlers(model,{...map,...surface,redraw},{inside:()=>true,ready(){},finish:assert.fail,notify:assert.fail})
  surface.sync()
  handlers.addPoint([0,0])
  for(let i=0;i<100;i++)handlers.move([i,12])
  assert.equal(queue.size,1)
  const cb=queue.get(token);queue.delete(token);cb()
  assert.equal(frames,2)
  assert.deepEqual(drawn,[99,12])
  assert.equal(scene,0)
  let captures=0
  const ctx={canvas,drawImage(...args){assert.deepEqual(args,[layer,0,0,1440,900]);captures++}}
  surface.captureDraft(ctx)
  handlers.move([50,50])
  canvas.width=1200
  surface.sync()
  assert.equal(queue.size,0)
  assert.equal(layer.width,1200)
  active=false
  surface.sync()
  assert.ok(removed)
  surface.captureDraft(ctx)
  assert.equal(captures,1)
  surface.redrawDraft()
  assert.equal(scene,1)
})
function editor(shape){
  const points=structuredClone(shape),s={buffer:{kind:'area',points}},warnings=[]
  const edit=(at,button=0)=>boundaryGesture(s,map,at,button,{
    inside:([x,y])=>x>=0&&y>=0,notify:m=>warnings.push(m),update(){}
  })
  return {s,points,edit,warnings}
}

test('live measurements use metres and acres for either winding and narrow, concave sites',()=>{
  for(const shape of [block,block.toReversed()]){
    assert.equal(boundaryProblem(shape),null)
    assert.deepEqual(boundaryReading(shape,0),{point:shape[0],label:'100 m · 100 m · 10,000 m² · 2.47 ac',invalid:false})
  }
  assert.equal(boundaryProblem(courtyard),null)
  assert.match(boundaryReading(courtyard).label,/7,200 m²/)
  assert.equal(boundaryProblem([[0,0],[3,0],[1,120]]),null)
  assert.equal(boundaryProblem([[0,0],[50,0],...block.slice(1)]),null)
  assert.match(boundaryProblem([[0,0],[100,0],[50,0],[50,50]]),/doubling back/)
  assert.match(boundaryProblem([...block.slice(0,3),[50,0],[0,100]]),/cross or touch/)
  assert.match(boundaryProblem([[0,0],[1,0],[0,1]]),/1 m²/)
})

test('invalid drops and cancellation keep the original boundary, a corrected drag commits',()=>{
  const {s,points,edit,warnings}=editor(block)
  for(const target of [[30,140],[0,0],[-1,50]]){
    const drag=edit([100,0])
    drag.move([80,10],[80,10])
    drag.move(target,target)
    assert.equal(s.boundaryFeedback.invalid,true)
    drag.end()
    assert.deepEqual(points,block)
    assert.equal(s.boundaryFeedback,null)
  }
  assert.equal(warnings.length,3)
  const drag=edit([100,0])
  drag.move([80,10],[80,10])
  drag.end(true)
  assert.equal(s.boundaryFeedback,null)
  assert.deepEqual(points,block)
  const redo=edit([100,0])
  redo.move([30,140],[30,140])
  redo.move([80,10],[80,10])
  assert.equal(s.boundaryFeedback.invalid,false)
  redo.end()
  assert.deepEqual(points[1],[80,10])
  assert.equal(s.boundaryFeedback,null)
})

test('held insert and right-click removal cannot cut through a different edge',t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  const {s,points,edit,warnings}=editor(courtyard)
  edit([0,0],2).end()
  assert.deepEqual(points,courtyard)
  const hold=edit([50,0])
  t.mock.timers.tick(320)
  assert.equal(s.boundaryFeedback.invalid,false)
  hold.move([50,70],[50,70])
  assert.equal(s.boundaryFeedback.invalid,true)
  hold.end()
  assert.equal(s.boundaryFeedback,null)
  assert.deepEqual(points,courtyard)
  assert.equal(warnings.length,2)
})

test('a tentative crossing closing edge can be resolved by adding one more corner',()=>{
  const model={drawing:'polygon',draft:courtyard.slice(0,-1)},warnings=[],finished=[]
  const draft=draftHandlers(model,map,{finish:p=>finished.push(p),notify:m=>warnings.push(m),inside:()=>true,ready(){}})
  assert.match(boundaryReading(model.draft).label,/Keep drawing/)
  draft.finish()
  assert.equal(warnings.length,1)
  assert.equal(finished.length,0)
  draft.addPoint([0,0])
  draft.finish()
  assert.deepEqual(finished,[courtyard])
})

test('a crossed lasso is rejected before frontage detection',()=>{
  const model={drawing:'lasso',draft:[]},warnings=[]
  const draft=draftHandlers(model,map,{finish:assert.fail,notify:m=>warnings.push(m),inside:()=>true,ready(){}})
  draft.brushStart([0,0])
  draft.brushMove([100,100])
  draft.brushMove([0,100])
  draft.brushEnd([100,0])
  assert.match(warnings[0],/cross or touch/)
  assert.equal(model.draft.length,4)
})

test('the first corner advertises closure only on a ready draft',()=>{
  const hint=s=>mapHint(s,map,[0,0])
  assert.match(hint({tool:'area',ink:block}),/Click to finish/)
  assert.match(hint({blockPick:{drawing:'polygon',draft:block}}),/Click to finish/)
  assert.doesNotMatch(hint({tool:'area',ink:block.slice(0,2)}),/finish/)
  assert.doesNotMatch(hint({tool:'area',buffer:{kind:'area',points:block}}),/finish/)
})
