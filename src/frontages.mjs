// A zone is an envelope with its first edge on the property line. Orient
// every row so +v points into the site, to the right of the directed edge.
import {selection} from './region.mjs'
import {cubicOf,extents,intersects,sample} from './spatial.mjs'
import {distance,subdivide} from './geometry/curves.mjs'
import {runCorners,networkHalfWidth} from './zoning.mjs'
import {junctionLinks} from './network-joins.mjs'
import {footprint} from './asset-pin.mjs'
import {lotOutline} from './transit.mjs'

const CELL=8, EPS=1e-6, MAX_ZONES=100
const edges=p=>p.map((a,i)=>[a,p[(i+1)%p.length]])
const pad=([x,y,u,v],r)=>[x-r,y-r,u+r,v+r]
const round=n=>Math.round(n*100)/100

// Zoning block coordinates and road curves are serialized independently.
// Allow the same 25 mm tolerance used to join adjacent saved blocks, so
// float noise at a shared curb doesn't cost a whole frontage or corner.
export function curbPoint([x,y]){
  const align=v=>Math.abs(v-Math.round(v/CELL)*CELL)<.025?Math.round(v/CELL)*CELL:v
  return [align(x),align(y)]
}

function frame(start,end){
  const length=distance(start,end)
  if(length<EPS)return null
  const [x,y]=start,a=(end[0]-x)/length,b=(end[1]-y)/length
  const at=(u,v)=>[x+a*u-b*v,y+b*u+a*v]
  const local=([p,q])=>[(p-x)*a+(q-y)*b,(q-y)*a-(p-x)*b]
  return {start,end,length,at,local}
}
function rect(f,lo,hi,d){
  return [f.at(lo,0),f.at(hi,0),f.at(hi,d),f.at(lo,d)]
}

// The full lot depth has to stay inside the lasso, including between its
// corners. Take the middle cross-section and remove every projection of a
// boundary edge crossing the open band. This also works for concave sites.
function cut(ranges,left,right){
  if(right-left<EPS)return ranges
  const parts=[]
  for(const [a,b] of ranges){
    if(left>=b||right<=a)parts.push([a,b])
    else{
      if(left>a)parts.push([a,left])
      if(right<b)parts.push([right,b])
    }
  }
  return parts
}
function section(poly,y,width){
  const xs=[]
  for(const [[a,b],[c,d]] of poly){
    if((b>y)!==(d>y))xs.push(a+(c-a)*(y-b)/(d-b))
  }
  xs.sort((a,b)=>a-b)
  const spans=[]
  for(let i=1;i<xs.length;i+=2){
    const l=Math.max(0,xs[i-1]),r=Math.min(width,xs[i])
    if(r-l>=CELL-EPS)spans.push([l,r])
  }
  return spans
}
function crossSection(poly,y){
  let lo=Infinity,hi=-Infinity
  for(const [[a,b],[c,d]] of poly){
    if(Math.abs(b-y)<EPS){lo=Math.min(lo,a);hi=Math.max(hi,a)}
    if((b>y)!==(d>y)){
      const x=a+(c-a)*(y-b)/(d-b)
      lo=Math.min(lo,x);hi=Math.max(hi,x)
    }
  }
  return [lo,hi]
}
function projectEdge([a,b],[c,d],depth){
  if(Math.max(b,d)<=EPS||Math.min(b,d)>=depth-EPS)return null
  if(Math.abs(b-d)<EPS)return [Math.min(a,c),Math.max(a,c)]
  const x=y=>a+(c-a)*Math.min(1,Math.max(0,(y-b)/(d-b)))
  const u=x(0),v=x(depth)
  return [Math.min(u,v),Math.max(u,v)]
}
function envelope(f,site,d,occupied){
  site.spend(site.sides.length+occupied.length)
  const poly=edges(site.sides.map(([p])=>f.local(p)))
  let spans=section(poly,d/2,f.length)
  if(!spans.length)return []
  for(const [a,b] of poly){
    const interval=projectEdge(a,b,d)
    if(interval)spans=cut(spans,...interval)
    if(!spans.length)return []
  }
  // An inset building line stays inside the lasso, but access to it still
  // needs to clear the entire gap from the actual curb.
  const inset=f.inset??0
  const box=extents([f.at(0,-inset),f.at(f.length,-inset),f.at(f.length,d),f.at(0,d)])
  let gaps=[[0,f.length]]
  for(const barrier of occupied){
    if(!intersects(box,barrier.box))continue
    // Primary cells establish the grid, not clearance from a side street.
    const points=barrier.kind&&f.source==='zoning'?barrier.points.map(p=>curbPoint(f.local(p))):barrier.points.map(f.local)
    let lo=Infinity,hi=-Infinity
    const fromCurb=inset?points.map(([x,y])=>[x,y+inset]):points
    for(const [a,b] of edges(fromCurb)){
      const interval=projectEdge(a,b,d+inset)
      if(interval){lo=Math.min(lo,interval[0]);hi=Math.max(hi,interval[1])}
    }
    if(hi>=lo){
      spans=cut(spans,lo,hi)
      gaps=cut(gaps,lo,hi)
    }
    if(!spans.length)return []
  }
  // A convex site allows us to restore the angled end of the block after
  // measuring the rectangle. Never widen across an obstruction or corner
  // already claimed by another street. Keep game cells on their exact grid.
  if(f.source==='zoning'||!site.convex)return spans
  const [frontL,frontR]=crossSection(poly,0),[rearL,rearR]=crossSection(poly,d)
  return spans.map(([a,b])=>{
    const [l,r]=gaps.find(([l,r])=>a>=l&&b<=r)
    const limit=Math.min(4,(b-a)/6)
    const lo=Math.max(l,a-limit,frontL),hi=Math.min(r,b+limit,frontR)
    return [lo,hi,Math.max(lo,rearL),Math.min(hi,rearR)]
  })
}

// At a bend use short straight chords. Bound the control hull's error so a
// long curve cannot project a row across the inside of a bend.
function chords(c,emit,level=0){
  const f=frame(c[0],c[3])
  const bend=f?Math.max(...c.slice(1,3).map(p=>Math.abs(f.local(p)[1]))):Infinity
  if(level<9&&bend>.6){
    for(const half of subdivide(c,.5))chords(half,emit,level+1)
  }else if(f)emit(f,bend)
}
function barrier(points,kind){
  return {points,box:extents(points),kind}
}

// The obstacle needs short chords to follow a bend closely. On a cul-de-sac
// those same chords can all be narrower than a two-cell home. Group neighboring
// chords for frontage only, keeping each side outside its own curb envelope.
function curvedRows(pieces,fields,rows){
  const visit=(lo,hi)=>{
    const first=pieces[lo],last=pieces[hi-1]
    const f=frame(first.f.start,last.f.end)
    if(!f&&hi-lo===1)return
    let left=0,right=0,bend=0
    if(f)for(let i=lo;i<hi;i++){
      const {f:part,strip}=pieces[i]
      bend=Math.max(bend,Math.abs(f.local(part.end)[1]))
      for(const point of strip){
        const [,v]=f.local(point)
        left=Math.min(left,v);right=Math.max(right,v)
      }
    }
    const mid=Math.floor((lo+hi)/2)
    // A chord is shorter than its arc. Don't trade two usable single-cell
    // frontages for one that still cannot take a two-cell house.
    const splitNarrow=hi-lo>1&&f&&f.length<2*CELL-EPS&&
      distance(first.f.start,pieces[mid-1].f.end)>=CELL-EPS&&
      distance(pieces[mid].f.start,last.f.end)>=CELL-EPS
    if(hi-lo>1&&(!f||f.length>4*CELL||bend>3||splitNarrow)){
      visit(lo,mid);visit(mid,hi)
    }else if(f.length>=CELL){
      const street=pieces[Math.floor((lo+hi-1)/2)].fields??fields
      rows.push({...frame(f.at(0,right),f.at(f.length,right)),...street},
        {...frame(f.at(f.length,left),f.at(0,left)),...street})
    }
  }
  if(pieces.length)visit(0,pieces.length)
}

// On a finely segmented turnaround, a whole saved road edge can be shorter
// than a two-cell lot. Reassemble these edges for frontage only. Keep each curb
// strip as an obstacle, and never span a fork or a break in the street.
function shortRows(short,joins,rows){
  function extend(piece,end){
    const chain=[]
    for(;;){
      const arms=joins.get(piece.nodes[end])
      if(arms?.length!==2)break
      const next=arms.find(arm=>arm&&arm!==piece)
      if(!short.has(next)||next.fields.name!==piece.fields.name||next.width!==piece.width)break
      const enter=next.nodes[0]===piece.nodes[end]?0:1
      const joint=piece.ends[end],other=next.ends[enter]
      if(distance(joint,other)>.025||Math.abs(piece.heights[end]-next.heights[enter])>.25)break
      const f=frame(piece.ends[1-end],joint)
      // Limit heading changes to about 30 degrees. A square alley corner
      // should never become a single diagonal frontage.
      const [u,v]=f.local(next.ends[1-enter])
      if(u-f.length<Math.abs(v)*1.7)break
      short.delete(next)
      chain.push(...(enter?reverse(next.parts):next.parts))
      piece=next
      end=1-enter
    }
    return chain
  }
  function reverse(parts){
    return parts.slice().reverse().map(p=>({...p,f:frame(p.f.end,p.f.start)}))
  }
  for(const piece of short){
    short.delete(piece)
    const parts=[...reverse(extend(piece,0)),...piece.parts,...extend(piece,1)]
    curvedRows(parts,piece.fields,rows)
  }
}
const networks=new WeakMap()
function roadIndex(edges){
  if(!networks.has(edges)){
    const list=[]
    for(const [i,e] of edges.entries()){
      if(!['roads','rails'].includes(e.kind)||e.pts?.length!==12)continue
      const curve=cubicOf(e),width=networkHalfWidth(e)
      list.push({e,curve,width,key:'base-'+i,box:pad(extents(curve),width)})
    }
    networks.set(edges,list)
  }
  return networks.get(edges)
}

// Drawn ground routes have real plan geometry but no saved prefab or exact
// width. Reserve a provisional corridor only for the player's active layout.
function* routes(city,plan){
  yield* roadIndex(city.network??[])
  for(const route of plan.features??[]){
    if(!['road','rail'].includes(route.kind)||!['draft','accepted'].includes(route.status)||
      route.mode!=='ground'||route.snapshot&&route.snapshot!==city.id)continue
    const e={kind:route.kind+'s'},width=networkHalfWidth(e)
    for(const curve of route.cubics??[])
      yield {e,curve,width,key:route.id,planned:route,box:pad(extents(curve),width)}
  }
}

// Reserve shared-node gaps using the same topology and deck checks as the
// renderer. These connectors can obstruct parcels but never create frontage.
function readRoads(city,plan,site,occupied,clearanceOnly=false){
  const titles=new Map(),rows=[]
  const short=new Set(),joins=new Map()
  for(const title of plan.networkTitles??[])for(const id of title.segmentIds??[])titles.set(id,title)
  const box=pad(site.bounds,40),nearby=pad(box,160),arms=[]
  const add=(points,kind,street=false)=>{
    const item=barrier(points,kind)
    if(street)item.street=true
    occupied.push(item)
    if(occupied.length>5000)throw Error('Choose a smaller area to inspect individual frontages.')
  }
  function reserve(curve,kind,half,{emit,flush,street=false}={}){
    let previous
    chords(curve,(f,bend)=>{
      const width=half+bend
      if(!intersects(box,pad(extents([f.start,f.end]),width))){
        previous=null;flush?.();return
      }
      const strip=[f.at(0,-width),f.at(f.length,-width),f.at(f.length,width),f.at(0,width)]
      add(strip,kind,street)
      // Adjacent chords leave a wedge on the outside of a bend.
      if(previous){
        for(const [i,j] of [[1,0],[2,3]])if(distance(previous[i],strip[j])>.001)
          add([previous[i],f.start,strip[j]],kind)
      }
      previous=strip
      emit?.({f,width,strip})
    })
  }
  for(const {e,curve,key,width,box:bounds,planned} of routes(city,plan)){
    if(!intersects(nearby,bounds))continue
    if(e.nodes?.length)arms.push(e)
    if(!intersects(box,bounds))continue
    const title=titles.get(key)
    const elevated=!planned&&city.heights&&city.terrain&&[0,3].every(k=>{
      const h=sample(city,'terrain',...curve[k])
      return h!=null&&Math.abs(e.pts[k*3+1]-h)>3
    })
    const through=e.kind==='rails'||elevated||/highway|motorway|freeway|ramp|bridge|tunnel/i.test(e.prefab)||
      ['mainline','ramp'].includes(title?.role)
    if(clearanceOnly){reserve(curve,e.kind,width,{street:!through});continue}
    const fields={name:planned?.name||title?.title||e.prefab||'Road',source:'road',segmentId:key}
    const ends=[curve[0],curve[3]],length=distance(...ends)
    const nodes=Array.isArray(e.nodes)?e.nodes:[]
    const piece=!through&&length>EPS&&length<2*CELL&&nodes.length===2?
      {ends,fields,width,nodes,heights:[e.pts[1],e.pts[10]],parts:[]}:null
    if(e.kind==='roads')for(const id of nodes){
      if(!Number.isSafeInteger(id)||id<=0)continue
      if(!joins.has(id))joins.set(id,[])
      joins.get(id).push(piece)
    }
    let pieces=[]
    const flush=()=>{
      if(pieces.some(p=>p.f.length<2*CELL))curvedRows(pieces,fields,rows)
      else for(const {f,width} of pieces)
        rows.push({...frame(f.at(0,width),f.at(f.length,width)),...fields},
          {...frame(f.at(f.length,-width),f.at(0,-width)),...fields})
      pieces=[]
    }
    reserve(curve,e.kind,width,{emit:through?null:p=>pieces.push(p),flush})
    if(piece&&pieces.length&&distance(pieces[0].f.start,ends[0])<EPS&&distance(pieces.at(-1).f.end,ends[1])<EPS){
      piece.parts=pieces.map(p=>({...p,fields}))
      short.add(piece)
    }else flush()
  }
  if(arms.length>5000)throw Error('Choose a smaller area to inspect individual frontages.')
  for(const {c,edge} of junctionLinks(arms)){
    reserve(c.map(([x,y])=>[x,y]),edge.kind,networkHalfWidth(edge))
  }
  shortRows(short,joins,rows)
  return rows
}

export function networkClearance(city,plan,bounds){
  const occupied=[]
  readRoads(city,plan,{bounds},occupied,true)
  return occupied
}

// At a cul-de-sac the through road at the mouth can otherwise consume the
// entire stem. Require a real dead end inside the drawing, a confirmed fork,
// and a short, continuous chain. Never infer an end from the lasso alone.
function courtSegments(city,site){
  const joins=new Map(),ends=[],keys=new Set()
  const nearby=pad(site.bounds,128)
  for(const {e,curve,key,box} of roadIndex(city.network??[])){
    if(e.kind!=='roads'||e.nodes?.length!==2||!intersects(box,nearby))continue
    if(!e.nodes.every(id=>Number.isSafeInteger(id)&&id>0))continue
    for(const i of [0,1]){
      const node=e.nodes[i],other=e.nodes[1-i]
      if(!joins.has(node))joins.set(node,[])
      const arm={node,other,key,start:curve[i*3],end:curve[(1-i)*3],height:e.pts[10-i*9],entry:e.pts[1+i*9]}
      joins.get(node).push(arm)
      ends.push(arm)
    }
  }
  for(const first of ends){
    if(joins.get(first.node).length!==1||!site.contains(first.start))continue
    const chain=[]
    let arm=first,length=0
    while(arm&&chain.length<32){
      length+=distance(arm.start,arm.end)
      if(length>120)break
      chain.push(arm.key)
      const next=joins.get(arm.other)
      if(next.some(a=>distance(arm.end,a.start)>.025||Math.abs(arm.height-a.entry)>.25))break
      if(next.length>=3){
        if(length>=2*CELL)for(const k of chain)keys.add(k)
        break
      }
      const prev=arm
      arm=next.find(a=>a.key!==prev.key)
    }
  }
  return keys
}

// Convert row runs into uninterrupted street-facing columns. A hole in the
// middle of a column cuts off its rear cells even when those carry zoning.
function readGrid(zoning,site,roads,limit){
  const rows=[]
  for(const block of zoning?.grid??zoning?.blocks??[]){
    const [width,height]=block.size
    const [x,,z]=block.pos
    const r=Math.hypot(width,height)*4
    if(!intersects(site.bounds,[x-r,-z-r,x+r,-z+r]))continue
    const capacities=new Uint8Array(width)
    for(const [row,col,n] of block.runs){
      for(let i=col;i<col+n;i++)if(capacities[i]===row)capacities[i]++
    }
    let i=0
    while(i<width){
      const depth=capacities[i],start=i
      while(i<width&&capacities[i]===depth)i++
      if(!depth)continue
      const [b,a]=runCorners(block,[0,start,i-start])
      const f=frame(a,b)
      const mid=f.at(f.length/2,0)
      site.spend(roads.length)
      if(rows.length>=2000)throw Error('Choose a smaller area to inspect individual frontages.')
      // Parallel streets and service drives can both fall within tolerance.
      // Prefer the closest matching curb regardless of snapshot array order.
      let road,nearest=Infinity
      for(const r of roads){
        const [u,v]=r.local(mid)
        if(u< -1||u>r.length+1||Math.abs(v)>=6)continue
        const [x0,y0]=r.local(a),[x1,y1]=r.local(b)
        if(x1<=x0||Math.abs(y1-y0)>=1)continue
        const error=Math.abs(v)+Math.abs(y1-y0)
        if(error<nearest){nearest=error;road=r}
      }
      rows.push({...f,length:(i-start)*CELL,depth,source:'zoning',name:road?.name??(zoning.grid?'Saved grid':'Painted cells'),segmentId:road?.segmentId})
    }
  }
  if(!limit||!zoning?.grid)return rows
  // A single extra-deep column can cut a uniform street into three pieces
  // and leave none wide enough for a two-cell house. Trim just that column
  // to a neighbor's usable depth, even across save block seams. Never grow
  // a column, bridge a missing cell, or swallow a shallow isolated site.
  for(const row of rows){
    const deep=Math.min(limit,row.depth)
    if(row.length!==CELL||deep<3)continue
    site.spend(rows.length)
    let neighbor=0
    for(const r of rows){
      if(r===row)continue
      const [a,h]=row.local(r.start),[b,k]=row.local(r.end)
      if(b<=a||Math.max(Math.abs(h),Math.abs(k))>.025||
          Math.min(Math.abs(CELL-a),Math.abs(b))>.025)continue
      neighbor=Math.max(neighbor,r.depth)
    }
    if(neighbor>=Math.max(2,deep-2)&&neighbor<deep)row.trim=neighbor
  }
  for(const row of rows)if(row.trim)row.depth=row.trim
  return rows
}

// Adjacent save blocks are usually six or eight columns each. Join neighbors
// before arranging lots so a prefab can straddle a save serialization seam.
function merge(rows,depth){
  const merged=[]
  for(const row of rows){
    if(row.depth<depth)continue
    let next=row
    for(let i=0;i<merged.length;){
      const prev=merged[i]
      const [a,h]=prev.local(next.start),[b,k]=prev.local(next.end)
      if(Math.abs((prev.inset??0)-(next.inset??0))>EPS||b<a||Math.max(Math.abs(h),Math.abs(k))>.025||
          Math.min(Math.abs(prev.length-a),Math.abs(b))>.025){
        i++;continue
      }
      merged.splice(i,1)
      const start=a<0?next.start:prev.start
      let f=frame(start,a<0?prev.end:next.end)
      if(prev.source==='road'){
        // A nearly straight join can put the chord a few millimetres
        // inside its own road strip. Support both curb pieces from the
        // property side instead of throwing away the whole frontage.
        const offset=Math.max(0,f.local(prev.end)[1],f.local(next.start)[1],
          f.local(prev.start)[1],f.local(next.end)[1])
        if(offset>EPS)f=frame(f.at(0,offset),f.at(f.length,offset))
      }
      next={...prev,...f,length:prev.length+next.length}
      i=0
    }
    merged.push(next)
  }
  return merged
}

function drySpans(city,f,lo,hi,d){
  if(!city.water||!city.depths)return [[lo,hi]]
  const parts=[]
  let start=lo
  // Estimated roads can end between grid lines. Check the last fraction of
  // a cell too, including its outside edge along a quay or angled shoreline.
  for(let x=lo;x<hi-EPS;x+=CELL){
    const width=Math.min(CELL,hi-x)
    let wet=false
    // Include both the recessed building line and its approach to the curb.
    for(let y=-(f.inset??0);y<=d&&!wet;y=y<0?Math.min(0,y+4):y+4)for(const u of [0,width/2,width]){
      if(sample(city,'water',...f.at(x+u,y))>.1){wet=true;break}
    }
    if(wet){
      if(x-start>=CELL-EPS)parts.push([start,x])
      start=x+width
    }
  }
  if(hi-start>=CELL-EPS)parts.push([start,hi])
  return parts
}

function boundaryRows(site){
  const reversed=site.sides.reduce((sum,[[a,b],[c,d]])=>sum+a*d-b*c,0)<0
  return site.sides.map(([a,b],i)=>({
    ...(reversed?frame(b,a):frame(a,b)),name:'Edge '+(i+1),source:'boundary'
  })).filter(f=>f.length>=CELL-EPS)
}

// Recover each missed curb independently. A lasso can straddle one road
// while landing just inside every other sidewalk. Set back parallel to the
// road so a hand-drawn skew does not rotate an entire row of buildings.
function nearStreets(site,roads){
  const rows=[],boundary=boundaryRows(site)
  site.spend(boundary.length*roads.length)
  for(const road of roads)for(const side of boundary){
    const [u,v]=road.local(side.start),[x,y]=road.local(side.end)
    const inset=Math.max(v,y)
    if(x<=u||Math.abs(y-v)>.12*side.length||inset<=EPS||inset>CELL+EPS)continue
    const lo=Math.max(0,u),hi=Math.min(road.length,x)
    if(hi-lo<CELL-EPS)continue
    // A skewed side may barely cross the curb near a corner. Its tiny
    // exposed tip cannot support even one lot. Keep the parallel inset
    // for the rest of the edge, without offering a duplicate street.
    if(Math.min(v,y)<-EPS){
      const cross=u-v*(x-u)/(y-v)
      if((v<0?Math.min(hi,cross)-lo:hi-Math.max(lo,cross))>=CELL-EPS)continue
    }
    rows.push({...road,...frame(road.at(lo,inset),road.at(hi,inset)),inset})
    if(rows.length+roads.length>2000)throw Error('Choose a smaller area to inspect individual frontages.')
  }
  return rows
}

function spansFor(f,site,depth,occupied,city){
  const spans=[]
  for(let [a,b,left,right] of envelope(f,site,depth*CELL,occupied)){
    if(f.source==='zoning'){
      // Take only complete grid cells, even at intersections where differently
      // oriented rows can partially overlap in the original game data.
      a=Math.ceil((a-EPS)/CELL)*CELL
      b=Math.floor((b+EPS)/CELL)*CELL
    }
    if(b-a<CELL-EPS)continue
    for(const [lo,hi] of drySpans(city,f,a,b,depth*CELL)){
      const rearL=Math.max(lo,left??lo),rearR=Math.min(hi,right??hi)
      if(rearR>rearL+EPS)spans.push({lo,hi,rearL,rearR})
    }
  }
  return spans
}

// Measure the first usable row before reserving shared corners. Looking only
// at winning plots would make the other side of a narrow block unselectable.
function orientationsFor(rows,site,occupied,city){
  const choices=[]
  for(const f of merge(rows,1)){
    for(const {lo,hi} of spansFor(f,site,1,occupied,city)){
      choices.push({name:f.name,source:f.source,segmentId:f.segmentId??null,start:f.at(lo,0),end:f.at(hi,0)})
      if(choices.length>2000)throw Error('Choose a smaller area to inspect individual frontages.')
    }
  }
  return choices
}

function closestOrientation(orientations,preferred){
  if(!Array.isArray(preferred)||preferred.length!==2||
    !preferred.every(p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite))||!frame(...preferred))
    throw Error('Choose a frontage with two different endpoints.')
  let winner,best=Infinity
  for(const candidate of orientations){
    const f=frame(candidate.start,candidate.end)
    const [[a,b],[c,d]]=preferred.map(f.local)
    // Accept a clipped or reversed portion of an edge. A nearby parallel
    // street on the opposite side should lose to the one actually selected.
    const overlap=Math.min(Math.max(a,c),f.length)-Math.max(0,Math.min(a,c))
    if(overlap<=EPS||Math.abs(d-b)>Math.abs(c-a)*.2||Math.max(Math.abs(b),Math.abs(d))>24)continue
    const error=Math.abs(b)+Math.abs(d)+Math.abs(c-a)-overlap
    if(error<best){winner=candidate;best=error}
  }
  return winner
}

function distribute(rows,site,depth,occupied,city,zones,priority,{minLength=CELL,minDepth=1,mark=!!priority}={}){
  if(!rows.length)return
  const freehand=rows[0].source==='boundary'
  const maxDepth=Math.min(depth,Math.floor((Math.hypot(site.bounds[2]-site.bounds[0],site.bounds[3]-site.bounds[1])+EPS)/CELL),
    Math.max(...rows.map(r=>r.depth??depth)))
  const fixed=rows[0].source==='zoning'?null:merge(rows,depth)
  function spans(f,cells){
    if(!priority)return spansFor(f,site,cells,occupied,city)
    const [a,b]=f.local(priority.start),[c,d]=f.local(priority.end)
    if(c<=a||Math.max(Math.abs(b),Math.abs(d))>.05||c<=0||a>=f.length)return []
    return spansFor(f,site,cells,occupied,city).filter(({lo,hi})=>hi>a+EPS&&lo<c-EPS)
  }
  for(let cells=maxDepth;cells>=minDepth;cells--){
    const candidates=(fixed??merge(rows,cells)).map(f=>{
      return {f,best:Math.max(0,...spans(f,cells).map(s=>s.hi-s.lo))}
    }).filter(r=>r.best>=minLength-EPS).sort((a,b)=>b.best-a.best)
    for(const {f} of candidates){
      // Re-clip against all earlier claims so no two streets get the corner.
      let shallow
      for(let {lo,hi,rearL,rearR} of spans(f,cells)){
        if(zones.length>=MAX_ZONES)return
        if(hi-lo<minLength-EPS)continue
        if(cells<depth&&cells===1&&zones.length&&f.source!=='zoning')continue
        if(cells>1&&f.source==='road'&&(rearL>lo+EPS||rearR<hi-EPS)&&rearR-rearL>=minLength-EPS){
          // Keep gentle tapers for fitting. On a steep wedge a few metres
          // of triangular tip can steal a complete cell from the next strip.
          // A leading tip can also shift the first address off a full cell.
          const count=m=>Math.floor((m+EPS)/CELL)
          shallow??=spans(f,cells-1)
          for(const s of shallow){
            if(s.rearL>rearL+EPS||s.rearR<rearR-EPS)continue
            const shift=rearL>lo+EPS&&count(rearR-rearL)===count(rearR-lo)
            if(rearL-s.rearL>=minLength-EPS&&(shift||cells>2&&count(rearL-s.rearL)>count(lo-s.rearL)))lo=rearL
            if(cells>2&&s.rearR-rearR>=minLength-EPS&&count(s.rearR-rearR)>count(s.rearR-hi))hi=rearR
            break
          }
        }
        if(hi-lo>1023*CELL)throw Error('Choose a shorter street section under 8,184 m.')
        const polygon=[f.at(lo,0),f.at(hi,0),f.at(rearR,cells*CELL),f.at(rearL,cells*CELL)]
        const [start,end]=polygon
        const id=f.source+'-'+[...start,...end].map(v=>Math.round(v*100)).join('-')
        zones.push({id,start,end,polygon,depth:cells,side:'right',lengthM:round(hi-lo),
          name:f.name,segmentId:f.segmentId,source:f.source,...(mark?{preferred:true}:{})})
        // Keep later side streets out of this row's sidewalk access as well.
        occupied.push(barrier(f.inset?[f.at(lo,-f.inset),f.at(hi,-f.inset),end,polygon[2],polygon[3],start]:polygon))
      }
      if(freehand&&zones.length)return
    }
  }
}

// Compare opposing curbs in the first street's frame. The usable spans
// already stop at side streets, water and existing buildings. A nearly
// parallel strip must face inward across a substantial shared run.
function opposite(a,b,depth){
  const [u,v]=a.local(b.start),[x,y]=a.local(b.end)
  if(u<=x||Math.abs(v-y)>.22*(u-x))return
  const left=Math.max(0,x),right=Math.min(a.length,u),overlap=right-left
  if(overlap<Math.max(2*CELL,.5*Math.min(a.length,b.length))-EPS)return
  const gap=v+(y-v)*(u-(left+right)/2)/(u-x)
  if(gap<2*Math.min(2,depth)*CELL-EPS||gap>Math.max(2*depth*CELL,overlap)*1.5)return
  return {overlap,gap,mid:(left+right)/2}
}

// A player can turn a saved north/south layout sideways. In that case
// both side streets may be estimates, excluded from automatic allocation.
// Only unlock the opposite curb within this same block.
function facingPair(priority,orientations,depth,site,occupied){
  if(!priority||priority.source==='boundary')return
  const a=frame(priority.start,priority.end)
  let best
  for(const choice of orientations){
    const match=opposite(a,frame(choice.start,choice.end),depth)
    if(match&&(!best||match.gap<best.gap))best={...match,choice}
  }
  if(!best)return
  const {mid,gap}=best
  if(clearAcross(a,mid,gap,site,occupied,true))return best
}

function clearAcross(a,mid,gap,site,occupied,roadsOnly=false){
  const box=extents([a.at(mid,0),a.at(mid,gap)])
  site.spend(occupied.length+site.sides.length)
  const crosses=([p,q])=>{
    const [u,v]=a.local(p),[x,y]=a.local(q)
    if((u>mid)===(x>mid))return false
    const at=v+(y-v)*(mid-u)/(x-u)
    return at>EPS&&at<gap-EPS
  }
  return !site.sides.some(crosses)&&!occupied.some(b=>(!roadsOnly||b.kind)&&intersects(box,b.box)&&edges(b.points).some(crosses))
}

// After a player turns two rows, a single remaining grid address between
// their backs can face the old street. Leave that gap as yard space. Use
// the actual ends of both claims so unrelated narrow lots remain available.
function betweenYards(zone,first,second){
  if(zone.lengthM>=2*CELL)return false
  function touches(row,p,q){
    const f=frame(row.polygon[3],row.polygon[2])
    if(!f)return false
    const [u,v]=f.local(p),[x,y]=f.local(q)
    return u>=-CELL&&u<=f.length+CELL&&v>=-.025&&v<=CELL+.025&&y-v>Math.abs(x-u)
  }
  const joins=(p,q)=>first.some(r=>touches(r,p,q))&&second.some(r=>touches(r,q,p))
  return joins(zone.start,zone.end)||joins(zone.end,zone.start)
}

function continuousRows(sources,site,occupied,city,zones,priority,pair,pairedOnly=false){
  const runs=[]
  for(const source of sources)for(const choice of source.choices){
    if(source.explicit&&choice!==priority&&choice!==pair?.choice)continue
    const f=frame(choice.start,choice.end)
    if(f.length>=2*CELL-EPS)runs.push({...f,choice,source,preferred:choice===priority})
  }
  // Keep each decision local. A polygon can contain several differently
  // oriented blocks. Never select a single axis for the entire drawing.
  site.spend(runs.length*runs.length)
  for(const a of runs){
    a.score=a.length;a.gap=Infinity
    if(a.choice.source==='boundary')continue
    for(const b of runs){
      if(b===a)continue
      const pair=opposite(a,b,a.source.limit)
      if(!pair||pair.gap>=a.gap)continue
      a.partner=b;a.gap=pair.gap;a.mid=pair.mid;a.score=a.length+pair.overlap
    }
  }
  runs.sort((a,b)=>Number(b.preferred)-Number(a.preferred)||
    Number(b.choice.source==='zoning')-Number(a.choice.source==='zoning')||
    b.score-a.score||b.length-a.length)
  function claim(run,limit){
    const {choice,source,preferred}=run
    if(run.used||zones.length>=MAX_ZONES)return false
    run.used=true
    if(choice.source==='boundary'&&zones.length)return false
    const before=zones.length
    // Don't turn the narrow gap between back yards into a crosswise
    // sliver. A player-picked edge always gets the first opportunity.
    const minLength=Math.max(2*CELL,run.sideOfPair&&!preferred?run.length/2:0)
    const rows=source.rows.filter(f=>{
      const [a,b]=f.local(choice.start),[c,d]=f.local(choice.end)
      return c>a&&c>0&&a<f.length&&Math.max(Math.abs(b),Math.abs(d))<=.05
    })
    // On a taper, taking the deepest possible corner first can split one
    // long terrace into several stubs. Compare the widest unbroken run at
    // each depth, rewarding frontage by one extra cell of equivalent area.
    const minDepth=Math.min(2,source.limit)
    let score=0,bestDepth
    for(let depth=limit;depth>=minDepth;depth--){
      if((depth+1)*run.length<=score)break
      for(const f of merge(rows,depth)){
        const [a]=f.local(choice.start),[b]=f.local(choice.end)
        for(const {lo,hi} of spansFor(f,site,depth,occupied,city)){
          const width=Math.min(b,hi)-Math.max(a,lo)
          if(width<minLength-EPS||width*(depth+1)<=score)continue
          score=width*(depth+1);bestDepth=depth
        }
      }
    }
    if(!bestDepth)return false
    distribute(rows,site,bestDepth,occupied,city,zones,choice,{mark:preferred,minLength,minDepth})
    return zones.length>before
  }
  for(const a of runs){
    if(a.used)continue
    const b=a.partner
    // In automatic mode only take a clear two-sided block first. Single
    // streets, turnarounds and small gaps keep the compact infill pass.
    if(pairedOnly&&(!b||b.used||b.partner!==a||a.length<4*CELL||b.length<4*CELL||
        a.gap>=(a.source.limit+3)*CELL||a.length<a.gap||!clearAcross(a,a.mid,a.gap,site,occupied)))continue
    // Split shallow blocks before reserving either curb. Re-clip both
    // sides against the original geometry and the other side's claims.
    const depth=b&&!b.used?Math.min(a.source.limit,Math.ceil(Math.floor((a.gap+EPS)/CELL)/2)):a.source.limit
    const before=zones.length,barriers=occupied.length
    if(!claim(a,depth)||!b||!claim(b,b.source.limit)){
      // A missing rear cell or an obstruction may have made the partner
      // unusable. Give the full depth back to the compact pass in that case.
      if(pairedOnly){zones.length=before;occupied.length=barriers}
      continue
    }
    for(const side of runs){
      const [x,y]=a.local(side.start),[u,v]=a.local(side.end)
      if(Math.abs(v-y)>Math.abs(u-x)&&Math.min(x,u)<a.length+CELL&&Math.max(x,u)>-CELL&&
        Math.min(y,v)<a.gap+CELL&&Math.max(y,v)>-CELL)side.sideOfPair=true
    }
  }
}

export function detectFrontages(city,plan,{points,depth=4,preferred,frontageMode='auto',pattern='auto'},zoning){
  if(!Number.isInteger(depth)||depth<1||depth>128)throw Error('Use a lot depth of 1–128 cells.')
  if(!['auto','rows'].includes(pattern))throw Error('Choose automatic or continuous rows.')
  if(!['auto','saved','estimated'].includes(frontageMode))throw Error('Choose automatic, saved or estimated frontage.')
  const site=selection(city,{kind:'area',points})
  const turns=new Set()
  site.sides.forEach(([[a,b],[x,y]],i)=>{
    const [u,v]=site.sides[(i+1)%site.sides.length][1]
    const cross=(x-a)*(v-y)-(y-b)*(u-x)
    if(Math.abs(cross)>EPS)turns.add(Math.sign(cross))
  })
  site.convex=turns.size===1
  const occupied=[],zones=[],warnings=[],accessBounds=pad(site.bounds,CELL)
  const reserve=p=>{
    if(p&&intersects(extents(p),accessBounds))occupied.push(barrier(p))
  }
  for(const place of city.places??[])reserve(lotOutline(place))
  for(const f of plan.features??[]){
    if(f.kind==='pin'&&f.assetRef?.lotCells&&!['archived','declined'].includes(f.status))reserve(footprint(f))
  }
  const roads=readRoads(city,plan,site,occupied)
  if(roads.length>2000)throw Error('Choose a smaller area to inspect individual frontages.')
  const grid=frontageMode==='estimated'?[]:readGrid(zoning,site,roads,
    pattern==='auto'&&!preferred?depth:0)
  if(grid.length+roads.length>2000||occupied.length>5000)
    throw Error('Choose a smaller area to inspect individual frontages.')
  const sources=[]
  function add(rows,limit=depth){
    if(rows.length>2000)throw Error('Choose a smaller area to inspect individual frontages.')
    const choices=orientationsFor(rows,site,occupied,city)
    if(choices.length)sources.push({rows,limit,choices})
  }
  add(grid,Math.min(depth,64))
  const gameGrid=frontageMode==='auto'&&Array.isArray(zoning?.grid)
  const replaced=new Set()
  if(frontageMode!=='saved'&&roads.length)roads.push(...nearStreets(site,roads))
  if(frontageMode!=='saved'&&!gameGrid)add(roads)
  else if(gameGrid&&roads.length){
    // The saved cells own the automatic layout, even when no cells exist.
    // A short saved run at a corner mustn't hide the rest of that curb
    // from Face street. Offer the full run only as an explicit override.
    const saved=sources[0]?.choices??[]
    const choices=orientationsFor(roads,site,occupied,city).filter(o=>{
      site.spend(saved.length)
      const f=frame(o.start,o.end),covered=[]
      for(const slot of saved){
        const [u,v]=f.local(slot.start),[x,y]=f.local(slot.end)
        if(x<=u||Math.max(Math.abs(v),Math.abs(y))>=6||Math.abs(y-v)>=1||
            Math.min(x,f.length)-Math.max(0,u)<=EPS)continue
        covered.push({slot,u,x})
      }
      // Two saved runs can reach both corners and still miss a full cell
      // in the middle. Only hide the estimated curb if the union covers it.
      // Keep the existing one-cell tolerance at trimmed intersection ends.
      covered.sort((a,b)=>a.u-b.u)
      if(covered.length&&covered[0].u<=CELL+EPS){
        let hi=covered[0].x,gap=false
        for(let i=1;i<covered.length;i++){
          const {u,x}=covered[i]
          if(u-hi>=CELL-.025){gap=true;break}
          hi=Math.max(hi,x)
        }
        if(!gap&&f.length-hi<=CELL+EPS)return false
      }
      for(const {slot,u,x} of covered)if(u>=-EPS&&x<=f.length+EPS)replaced.add(slot)
      return true
    })
    if(choices.length)sources.push({rows:roads,limit:depth,choices,explicit:true})
  }
  if(frontageMode!=='saved'&&!gameGrid&&!sources.length){
    add(boundaryRows(site))
  }
  const orientations=sources.flatMap(s=>s.choices).filter(o=>!replaced.has(o))
  const priority=preferred!==undefined?closestOrientation(orientations,preferred):null
  const pair=facingPair(priority,orientations,depth,site,occupied)
  let turned
  // Honor one street before allocating the rest by depth and usable width.
  // The same clipping, water, grid and obstruction checks apply to both.
  if(pattern==='rows'){
    continuousRows(sources,site,occupied,city,zones,priority,pair)
    if(preferred!==undefined&&!zones.some(z=>z.preferred))
      warnings.push('That frontage cannot fit a continuous row. Try another street.')
    if(!zones.length)warnings.push('Rows need at least 16 m of continuous frontage. Try automatic layout or another edge.')
  }else if(preferred!==undefined){
    if(priority){
      const {rows,limit}=sources.find(s=>s.choices.includes(priority))
      const first=pair?Math.min(limit,Math.ceil(Math.floor((pair.gap+EPS)/CELL)/2)):limit
      distribute(rows,site,first,occupied,city,zones,priority)
      if(pair&&zones.length){
        const other=sources.find(s=>s.choices.includes(pair.choice))
        const split=zones.length
        distribute(other.rows,site,other.limit,occupied,city,zones,pair.choice,{mark:false})
        if(zones.length>split)turned={first:zones.slice(0,split),second:zones.slice(split),count:zones.length}
      }
    }
    if(!zones.length)warnings.push('That frontage is no longer available. Showing automatic alignment.')
  }
  if(pattern==='auto'&&!preferred&&depth>=3&&sources.some(s=>!s.explicit&&s.rows[0]?.source!=='boundary')){
    const courts=courtSegments(city,site)
    if(courts.size)for(const {rows,limit,explicit} of sources){
      if(!explicit)distribute(rows.filter(r=>courts.has(r.segmentId)),site,limit,occupied,city,zones,null,
        {minLength:2*CELL,minDepth:2})
    }
    continuousRows(sources,site,occupied,city,zones,null,null,true)
  }
  if(pattern==='auto')for(const {rows,limit,explicit} of sources){
    if(explicit)continue
    if(zones.length&&rows[0]?.source==='boundary')continue
    distribute(rows,site,limit,occupied,city,zones)
  }
  if(turned)for(let i=zones.length-1;i>=turned.count;i--){
    if(betweenYards(zones[i],turned.first,turned.second))zones.splice(i,1)
  }
  if(!zones.length&&gameGrid){
    warnings.push(orientations.length?'No usable game cells here. Pick a curb with Face street to try a custom layout.':
      'No game cells or usable street edges here. Include more of the block or draw a street line.')
  }else if(gameGrid&&!priority&&replaced.size){
    warnings.push('Some curbs have only partial game zoning. Use Face street to try the full street edge.')
  }else if(!zones.length&&pattern==='auto'&&frontageMode==='saved'){
    warnings.push(zoning?.grid||zoning?.blocks?.length?'No continuous saved cells reach a street edge inside this area.':'This snapshot has no saved zoning cells.')
  }else if(!zones.length&&pattern==='auto')warnings.push('No open strip at least 8 m wide and deep. Include more land along the street.')
  if(!zoning?.grid&&zones.some(z=>z.source==='zoning'))
    warnings.push('Only painted cells were saved. Unpainted zoning space is unknown.')
  if(zones.some(z=>z.source==='boundary'))warnings.push('Using your boundary. Check the street connection.')
  if(zones.some(z=>z.source==='road'))warnings.push('Street edges are estimated. Verify curb widths and access.')
  if(zones.some(z=>z.depth<depth))warnings.push('Some strips are shallower than requested to stay inside the site.')
  if(zones.length>=MAX_ZONES)warnings.push('Showing the first '+MAX_ZONES+' zones. Narrow the selection for more detail.')
  zones.sort((a,b)=>Number(!!b.preferred)-Number(!!a.preferred)||b.lengthM*b.depth-a.lengthM*a.depth)
  return {zones,orientations,warnings}
}
