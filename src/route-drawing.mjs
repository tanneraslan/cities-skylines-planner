import {distance,EPS,lerp,measureChain} from './geometry/curves.mjs'
import {analyzeRoute} from './geometry/analysis.mjs'

export const routeModes={straight:'Straight',curve:'Curve',complex:'Complex',continuous:'Continuous'}
export const startRoute=()=>({points:[],cubics:[],handles:[],length:0})

// Screen distances decide what the pointer can distinguish. The world
// cutoff also keeps zoomed-out or foreshortened targets from jumping far.
export function routeTargets(pixel,raw,project,terrain){
  const hits=[]
  let nearest
  function add(point,saved,height,node,mode){
    if(distance(raw,point)>20)return
    const known=Number.isFinite(height)
    const d=distance(pixel,project(point,saved&&known?height:undefined))
    if(!(d<11))return
    const ground=terrain(point)
    const unknown=!Number.isFinite(ground)||saved&&!known
    const separated=saved?Math.abs(height-ground)>2:mode!=='ground'
    const hit={point,d,height:saved?height:ground,node,unknown,separated}
    hits.push(hit)
    if(!nearest||d<nearest.d)nearest=hit
  }
  function resolve(){
    if(!nearest)return
    let node,lo=Infinity,hi=-Infinity,unknown=false,separated=false,multiple=false
    for(const hit of hits){
      if(hit.d>nearest.d+3)continue
      unknown||=hit.unknown
      separated||=hit.separated
      lo=Math.min(lo,hit.height);hi=Math.max(hi,hit.height)
      // Several arms of one junction can share an endpoint. Do not let
      // duplicate arms hide a parallel street or two unrelated nodes.
      if(Number.isSafeInteger(hit.node)&&hit.node>0){
        if(node&&node!==hit.node)multiple=true
        node=hit.node
      }
      if(distance(hit.point,nearest.point)>.05)multiple=true
    }
    if(unknown)return {warning:'No snap · Height unknown'}
    if(separated||hi-lo>2)return {warning:'No snap · Check deck level'}
    if(multiple)return {warning:'No snap · Multiple endpoints'}
    return {point:nearest.point}
  }
  return {
    plan:(point,mode='ground')=>add(point,false,null,null,mode),
    saved:(point,height,node)=>add(point,true,height,node),
    resolve
  }
}

// Same terrain analysis and limits as the draft review. Bound the work per
// pointer move on very long segments and distinguish missing samples from level ground.
export function terrainPreview(curve,tool,elevation,length=measureChain([curve])){
  const limit=tool==='rail'?1:6,step=Math.max(5,length/512)
  const {profile,maxGroundGrade}=analyzeRoute([curve],{elevation,maxGrade:limit,step})
  const steep=[],unknown=[]
  let last
  for(let i=1;i<profile.length;i++){
    const {groundGrade,point}=profile[i]
    const spans=groundGrade==null?unknown:Math.abs(groundGrade)>limit+EPS?steep:null
    if(spans){
      if(last!==spans)spans.push([profile[i-1].point])
      spans.at(-1).push(point)
    }
    last=spans
  }
  return {limit,peak:maxGroundGrade,steep,unknown,coarse:step>5}
}

function handleCount(draft,mode){
  if(mode==='straight'||mode==='continuous'&&draft.cubics.length)return 0
  return mode==='complex'?2:1
}

export function placingKnot(draft,mode){
  return !draft.points.length||draft.handles.length===handleCount(draft,mode)
}

export function routePrompt(draft,mode){
  if(!draft.points.length)return 'Set the start'
  if(draft.cubics.length>=350)return 'Finish this route'
  if(placingKnot(draft,mode))
    return mode==='continuous'&&draft.cubics.length?'Continue the tangent':'Set the end'
  if(mode==='complex')return draft.handles.length?'Set the arrival handle':'Set the departure handle'
  return 'Set the bend'
}

// Continue the incoming tangent with a cubic approximation of a circular
// arc. The chord bisects the two tangents. Refuse loops behind the start.
function continuation(previous,end){
  const start=previous[3],handle=previous[2],chord=distance(start,end)
  const h=distance(start,handle)
  if(h<.001)throw Error('Choose a new departure handle with Curve.')
  const tangent=start.map((x,i)=>(x-handle[i])/h)
  const direction=end.map((x,i)=>(x-start[i])/chord)
  const dot=tangent[0]*direction[0]+tangent[1]*direction[1]
  if(dot< -1e-6)throw Error('Keep the next point ahead of the tangent.')
  const reach=2*chord/(3*(1+dot))
  const a=start.map((x,i)=>x+reach*tangent[i])
  const b=end.map((x,i)=>x-reach*(2*dot*direction[i]-tangent[i]))
  return [start,a,b,end]
}

// One immutable step per click. Undo can recover a partially constructed
// bend, and the preview uses the very same geometry as the committed step.
export function addRoutePoint(draft,mode,end,inside){
  if(!Object.hasOwn(routeModes,mode))throw Error('Choose a drawing mode.')
  if(!inside(end))throw Error('Stay inside the city boundary.')
  if(draft.cubics.length>=350)throw Error('Finish this route before adding more segments.')
  const {points,cubics,handles}=draft,start=points.at(-1)
  if(!start)return {...draft,points:[end],previous:draft}
  if(distance(handles.at(-1)??start,end)<.05)return draft
  if(handles.length<handleCount(draft,mode))return {...draft,handles:[...handles,end],previous:draft,mode}
  if(distance(start,end)<.1)throw Error('Move the end away from the start.')
  let curve
  if(mode==='straight')curve=[start,lerp(start,end,1/3),lerp(start,end,2/3),end]
  else if(mode==='complex')curve=[start,...handles,end]
  else if(handles.length){
    // Elevate the quadratic exactly so both tangent lines meet at the bend.
    curve=[start,lerp(start,handles[0],2/3),lerp(end,handles[0],2/3),end]
  }else curve=continuation(cubics.at(-1),end)
  if(!curve.every(inside))throw Error('A tangent leaves the city boundary.')
  return {points:[...points,end],cubics:[...cubics,curve],handles:[],
    length:draft.length+measureChain([curve]),previous:draft,mode}
}
