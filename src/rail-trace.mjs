import {buildTopology,railContinuations} from './geometry/topology.mjs'
import {analyzeDesign} from './geometry/analysis.mjs'
import {measureChain} from './geometry/curves.mjs'
import {extents} from './spatial.mjs'

// Saved connectivity only. Reuse saved IDs and the graph's exact XYZ fallback.
// The loaded network is immutable. Release its index when the snapshot is gone.
const cache=new WeakMap()
function graph(city){
  if(cache.has(city.network))return cache.get(city.network)
  const {nodes,edges,summary}=buildTopology(city,[],{kind:'rail'})
  const byId=new Map(),byNode=new Map(nodes.map(n=>[n.id,{...n,incident:[]}]))
  for(const edge of edges){
    edge.length=measureChain(edge.cubics)
    byId.set(edge.sourceId,edge)
    byNode.get(edge.from).incident.push(edge)
    if(edge.to!==edge.from)byNode.get(edge.to).incident.push(edge)
  }
  const index={byId,byNode,summary}
  cache.set(city.network,index)
  return index
}

// Minimum heap of tentative horizontal distances. Settled entries are final.
function push(heap,item){
  let i=heap.length
  while(i>0){
    const parent=(i-1)>>1
    if(heap[parent].distance<=item.distance)break
    heap[i]=heap[parent];i=parent
  }
  heap[i]=item
}
function pop(heap){
  const first=heap[0],tail=heap.pop()
  if(heap.length){
    let i=0
    while(i*2+1<heap.length){
      let child=i*2+1
      if(heap[child+1]?.distance<heap[child].distance)child++
      if(tail.distance<=heap[child].distance)break
      heap[i]=heap[child];i=child
    }
    heap[i]=tail
  }
  return first
}

function shortest(byNode,first,last){
  if(first===last)return [{edge:first,reverse:false}]
  const heap=[],best=new Map()
  function offer(node,distance,step){
    if(best.has(node)&&best.get(node)<=distance)return
    best.set(node,distance)
    push(heap,{node,distance,step})
  }
  // Count both selected segments in full. Approach either end of the last.
  for(const reverse of [false,true])offer(reverse?first.from:first.to,first.length,{edge:first,reverse})
  while(heap.length){
    const {node,distance,step}=pop(heap)
    if(distance!==best.get(node))continue
    if(node===last.from||node===last.to){
      const path=[{edge:last,reverse:node!==last.from}]
      for(let s=step;s;s=s.previous)path.push(s)
      return path.reverse()
    }
    for(const edge of byNode.get(node).incident){
      const reverse=edge.from!==node
      offer(reverse?edge.from:edge.to,distance+edge.length,{edge,reverse,previous:step})
    }
  }
  return null
}

// Use saved 3D track controls, including elevated decks. Never interpolate
// across a junction gap. Cache extrema only, not full route sample arrays.
function limits(edge){
  if(edge.metrics)return edge.metrics
  let steep=null,tight=null
  if(edge.length>0){
    const curve=edge.cubics[0].map(([x,y],i)=>[x,y,edge.heights[0][i]])
    try{
      for(const {point,grade,radius} of analyzeDesign([curve]).profile){
        if(grade!=null&&(!steep||Math.abs(grade)>steep.grade))steep={point,grade:Math.abs(grade)}
        if(radius!=null&&(!tight||radius<tight.radius))tight={point,radius}
      }
    }catch(error){
      if(!(error instanceof RangeError))throw error
      steep=tight=null
    }
  }
  return edge.metrics={steep,tight}
}

export function traceRail(city,{snapshot,fromId,toId}){
  if(city.id!==snapshot)throw Error('Save changed. Select the tracks on the current map.')
  const {byId,byNode,summary}=graph(city)
  const first=byId.get(fromId),last=byId.get(toId)
  if(!first||toId!==undefined&&!last)throw Error('Choose a saved railway segment from this snapshot.')
  const connections=['start','end'].map(endpoint=>{
    const node=byNode.get(endpoint==='start'?first.from:first.to)
    const options=railContinuations(node.incident,node.id,fromId,endpoint)
    return {endpoint,point:node.point,degree:node.degree,nodeId:node.id,height:node.height,
      status:node.degree===1?'open':node.degree===2?'joined':'junction',
      continuationCount:options.length,continuations:options.slice(0,12)}
  })
  const report={snapshot,fromId,toId,summary,connections}
  if(!last)return report
  const steps=shortest(byNode,first,last)
  if(!steps)return {...report,connected:false,path:[]}
  let length=0,largestTurn=null,junctionCount=0,fallbackCount=0,steepest=null,tightest=null,unknownGrades=0
  const path=steps.map(({edge,reverse},i)=>{
    length+=edge.length
    const {steep,tight}=limits(edge)
    if(!steep)unknownGrades++
    else if(!steepest||steep.grade>steepest.grade)steepest={...steep,id:edge.sourceId}
    if(tight&&(!tightest||tight.radius<tightest.radius))tightest={...tight,id:edge.sourceId}
    const item={id:edge.sourceId,reverse,length:edge.length,maxGrade:steep?.grade??null,minRadius:tight?.radius??null}
    if(i){
      const previous=steps[i-1],node=byNode.get(reverse?edge.to:edge.from)
      const options=railContinuations(node.incident,node.id,previous.edge.sourceId,previous.reverse?'start':'end')
      const turn=options.find(o=>o.targetId===edge.sourceId&&o.toward===(reverse?'start':'end'))
      const fallback=node.savedId==null
      if(fallback)fallbackCount++
      if(node.degree>=3)junctionCount++
      item.entry={point:node.point,degree:node.degree,fallback,deflection:turn?.deflection??null}
      if(turn&&(!largestTurn||turn.deflection>largestTurn.deflection))
        largestTurn={...item.entry,fromId:previous.edge.sourceId,toId:edge.sourceId}
    }
    return item
  })
  const bounds=extents(steps.flatMap(s=>s.edge.cubics.flat()))
  return {...report,connected:true,bounds,length,path,largestTurn,junctionCount,fallbackCount,steepest,tightest,unknownGrades}
}
