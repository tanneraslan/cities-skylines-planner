// All vertices are [east, south, height] in metres. The tilted view is an
// inspection surface; schematic widths and lot envelopes never become edits.
import {sample,intersects} from '/spatial.mjs'
import {styles} from './network.mjs'
import {lotOutline} from '/transit.mjs'
import {pinEnvelope} from '/asset-pin.mjs'
import {colors} from '/scene.mjs'
import {lotTransform,modelFaces} from '/building-model.mjs'
import {fittedTransform} from '/lot-fit.mjs'
import {pickSurface} from './projection.mjs'
const rgb=s=>[1,3,5].map(i=>parseInt(s.slice(i,i+2),16)/255)
const tint=(c,k)=>c.map(n=>Math.min(1,n*k))
const offset=(p,n,k,h)=>[p[0]+n[0]*k,p[1]+n[1]*k,h]
const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1])
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x))
export function meshBuilder(textured=false,capacity=textured?8192:65536){
  let data=new Float32Array(capacity),used=0
  function vertex(a,c,uv,i,layer=0){
    if(used+9>data.length){const next=new Float32Array(data.length*2);next.set(data);data=next}
    data[used++]=a[0];data[used++]=a[1];data[used++]=a[2]
    data[used++]=c[0];data[used++]=c[1];data[used++]=c[2]
    if(textured){
      data[used++]=uv?.[i]??0;data[used++]=uv?.[i+1]??0;data[used++]=layer
    }
  }
  function tri(a,b,c,color){vertex(a,color);vertex(b,color);vertex(c,color)}
  function quad(a,b,c,d,color){tri(a,b,c,color);tri(a,c,d,color)}
  function box(corners,h,top,color){
    const upper=corners.map(([x,y])=>[x,y,top])
    const lower=corners.map(([x,y])=>[x,y,h])
    for(let i=0;i<4;i++){
      const j=(i+1)%4
      quad(lower[i],lower[j],upper[j],upper[i],tint(color,[.72,.58,.76,.62][i]))
    }
    quad(...upper,color)
  }
  return {vertex,tri,quad,box,result:()=>data.subarray(0,used)}
}
function path(c,step=6){
  const n=clamp(Math.ceil((distance(c[0],c[1])+distance(c[1],c[2])+distance(c[2],c[3]))/step),2,320)
  return Array.from({length:n+1},(_,i)=>{
    const t=i/n,u=1-t
    return c[0].map((x,k)=>x*u**3+3*c[1][k]*u*u*t+3*c[2][k]*u*t*t+c[3][k]*t**3)
  })
}
// The GPU samples the saved height and water fields. Only the horizontal
// grid changes as the viewport moves. A fine patch under the target is
// surrounded by coarser rings extending to the actual city boundary.
export function terrainMesh({minX,maxX,minZ,maxZ},x,y,step){
  if(!(step>0&&Number.isFinite(step)))throw Error('Invalid ground spacing')
  const reach=Math.max(x-minX,maxX-x,y+maxZ,-minZ-y)
  const levels=[]
  let hole=0,n=128,cells=0
  for(;;){
    const rim=n*step<reach
    levels.push({n,hole,step,rim})
    cells+=4*(n*n-hole*hole)
    if(!rim)break
    hole=n/4;n=64;step*=4
  }
  const data=new Float32Array(cells*12)
  let k=0
  for(const {n,hole,step,rim} of levels){
    // Four fine edges meet one coarse edge. Collapse rim vertices onto
    // their coarse neighbours to prevent cracks even on steep banks.
    function vertex(i,j){
      const u=rim&&Math.abs(j)===n?Math.round(i/4)*4:i
      const v=rim&&Math.abs(i)===n?Math.round(j/4)*4:j
      data[k++]=clamp(x+u*step,minX,maxX)
      data[k++]=clamp(y+v*step,-maxZ,-minZ)
    }
    for(let j=-n;j<n;j++)for(let i=-n;i<n;i++){
      if(i>=-hole&&i<hole&&j>=-hole&&j<hole)continue
      vertex(i,j);vertex(i+1,j);vertex(i+1,j+1)
      vertex(i+1,j+1);vertex(i,j+1);vertex(i,j)
    }
  }
  return data
}
function ribbon(m,points,width,color,edge,thick=0){
  let old
  for(let i=0;i<points.length;i++){
    const p=points[i],a=points[i-1]||p,b=points[i+1]||p,len=distance(a,b)||1
    const n=[(a[1]-b[1])/len,(b[0]-a[0])/len]
    const w=width/2,k=edge?w*.82:w
    const v=[offset(p,n,-w,p[2]),offset(p,n,-k,p[2]),offset(p,n,k,p[2]),offset(p,n,w,p[2])]
    if(old){
      m.quad(old[1],old[2],v[2],v[1],color)
      if(edge){
        m.quad(old[0],old[1],v[1],v[0],edge)
        m.quad(old[2],old[3],v[3],v[2],edge)
      }
      if(thick)for(const j of [0,3])m.quad(old[j],v[j],offset(v[j],n,0,p[2]-thick),offset(old[j],n,0,old[j][2]-thick),[.42,.4,.37])
    }
    old=v
  }
}
function ground(city,[x,y],water){
  return (sample(city,'terrain',x,y)??city.seaLevel)+(water&&sample(city,'water',x,y)||0)
}

// Anchor a dash at both abutments. Skipping every fourth sampled vertex used
// to erase the last span on certain lengths and left straight bridges solid.
function bridge(m,points,width,color){
  const lengths=points.slice(1).map((p,i)=>distance(p,points[i]))
  const total=lengths.reduce((a,b)=>a+b,0)
  const gaps=Math.min(512,Math.floor(total/Math.max(12,width*5)))
  if(!gaps)return ribbon(m,points,width,color,[1,1,1])
  const unit=total/(gaps*4+3)
  let start=0,i=0
  for(let j=0;j<=gaps;j++){
    const left=j*4*unit,right=j===gaps?total:left+3*unit
    const dash=[]
    while(i<lengths.length){
      const end=start+lengths[i]
      if(end>left&&lengths[i]>0){
        const at=d=>points[i].map((v,k)=>v+(points[i+1][k]-v)*(d-start)/lengths[i])
        if(!dash.length)dash.push(at(Math.max(left,start)))
        dash.push(at(Math.min(right,end)))
        if(end>=right)break
      }
      start=end;i++
    }
    ribbon(m,dash,width,color,[1,1,1])
  }
}
export function baseMesh(s,network,box,step,focus){
  const city=s.city,l=s.layers
  const surfaces=meshBuilder(),decks=new Map()
  const inBox=([x,y])=>x>=box[0]&&x<=box[2]&&y>=box[1]&&y<=box[3]
  for(const part of [...network.parts,...network.joins]){
    if(!l[part.edge.kind]||!intersects(part.bounds,box))continue
    const {type,width}=part.style,rail=type==='rail',style=styles[type]
    const [x,y,r,d]=part.bounds
    const far=focus&&(x>focus[2]||r<focus[0]||y>focus[3]||d<focus[1])
    const pts=path(part.c,far?50:clamp(step,5,25))
    const projected=pts.map(p=>ground(city,p,l.water))
    const w=Math.max(step*.28,width)
    const road=pts.map(([x,y,h])=>[x,y,h+.55])
    // Reuse the same deck elevations and display joins for selection in 3D.
    if(!decks.has(part.edge))decks.set(part.edge,[])
    decks.get(part.edge).push(road)
    if(road.some((p,i)=>p[2]-projected[i]>3)){
      const shadow=road.map(([x,y,h],i)=>[x+(h-projected[i])*.32,y+(h-projected[i])*.35,projected[i]+.15])
      ribbon(surfaces,shadow,w+1,[.53,.56,.49])
    }
    // Road deck colors follow the flat map. Bed edges and shallow sides
    // make vertical separation legible from an oblique view.
    ribbon(surfaces,road,w,rail?[.69,.65,.61]:rgb(style.fill),rgb(style.edge),1.25)
    if(!far&&step<8)for(const p of [road[0],road.at(-1)]){
      const c=rail?[.69,.65,.61]:rgb(style.fill)
      for(let j=0;j<10;j++){
        const rim=k=>offset(p,[Math.sin(k*Math.PI/5),Math.cos(k*Math.PI/5)],w*.405,p[2]+.02)
        surfaces.tri([p[0],p[1],p[2]+.02],rim(j),rim(j+1),c)
      }
    }
  }
  if(l.lots)for(const place of city.places||[]){
    const outline=lotOutline(place)
    if(!outline||!inBox(outline[0]))continue
    const h=ground(city,outline[0],l.water)
    surfaces.box(outline,h-2,h+5,[.98,.97,.92])
  }
  return {surfaces:surfaces.result(),decks}
}
export function massMesh(entries){
  const m=meshBuilder(true),layers=new Map(),surfaces=[]
  let textured=0
  for(const [i,{base:h,lot,fit,model}] of entries.entries()){
    const count=lot.namedFloors??2
    const roof=h+count*3.5+.75
    const outline=fit?.outline??lot.outline
    const base=outline.map(p=>mixCorner(p,lot.center,.97))
    // The selection outline is drawn on the interactive overlay.
    if(model){
      const transform=fit?.adjusted?fittedTransform(lot,outline,h+.07):lotTransform(lot,h+.07)
      m.box(outline,h-.1,h+.05,fit?.blocked?[1,.63,.55]:[.78,.85,.78])
      ribbon(m,[...outline,outline[0]].map(([x,y])=>[x,y,h+.08]),.19,[.3,.44,.43])
      if(lot.showFront!==false)ribbon(m,outline.slice(0,2).map(([x,y])=>[x,y,h+.1]),.65,[1,.61,.13])
      const start=m.result().length
      let painted=false
      modelFaces(model,(p,a,b,c,color,{tile,uv},light)=>{
        if(!tile)return m.tri(transform(p,a),transform(p,b),transform(p,c),color)
        painted=true
        if(!layers.has(tile))layers.set(tile,layers.size+1)
        const layer=layers.get(tile),shade=[light,light,light]
        m.vertex(transform(p,a),shade,uv,a/3*2,layer)
        m.vertex(transform(p,b),shade,uv,b/3*2,layer)
        m.vertex(transform(p,c),shade,uv,c/3*2,layer)
      })
      if(painted)textured++
      surfaces[i]=pickSurface(m.result().subarray(start),9)
      continue
    }
    const start=m.result().length
    const tone=lot.namedFloors?[.48,.78,.76]:[.89,.88,.81]
    m.box(base,h-1,roof,tone)
    const cap=base.map(p=>mixCorner(p,lot.center,.89))
    m.box(cap,roof,roof+.25,tint(tone,.88))
    for(let j=1;j<count;j++)m.box(base.map(p=>mixCorner(p,lot.center,1.005)),h+j*3.5,h+j*3.5+.18,tint(tone,.72))
    ribbon(m,base.slice(0,2).map(([x,y])=>[x,y,roof+.35]),.85,[1,.67,.22])
    surfaces[i]=pickSurface(m.result().subarray(start),9)
  }
  return {vertices:m.result(),tiles:[...layers.keys()],surfaces,textured}
}
function mixCorner([x,y],[cx,cy],factor){
  return [cx+(x-cx)*factor,cy+(y-cy)*factor]
}
export function visiblePlans(s,{solo=false,showInk=true}={}){
  if(!showInk)return []
  const l=s.layers,items=[]
  const working=s.tab==='Projects'&&s.studioVisible
  let selected
  for(const original of s.plan.features){
    if(solo&&original.id!==s.selection)continue
    if(['declined','archived'].includes(original.status))continue
    if(working?!working.has(original.id):!l[original.status]||original.author==='legacy'&&!l[original.category==='former'?'former':'legacy'])continue
    if(original.kind==='pin'&&original.assetRef&&l.buildings===false)continue
    if(original.service&&(!l.facilities||l['svc_'+original.service]===false))continue
    const f=working&&s.studioTrimmed?.get(original.id)||original
    if(f.id===s.selection)selected=f
    else items.push(f)
  }
  if(selected)items.push(selected)
  return items
}

export function planMesh(s,zoom,options={}){
  const m=meshBuilder(false,options.editOnly?512:options.buildingPass?4096:undefined),l=s.layers,city=s.city
  const editing=s.buffer?.assetRef?s.buffer:null
  if(options.editOnly&&(!editing||l.buildings===false||options.showInk===false))return m.result()
  const terrain=p=>ground(city,p,l.water)
  const point=p=>[p[0],p[1],terrain(p)+2]
  const width=clamp(3/zoom,1.4,36)
  for(const edge of options.editOnly||options.buildingPass?[]:city.utilities||[]){
    if(!l[edge.kind]||!['power','pipe'].includes(edge.kind))continue
    const c=[0,3,6,9].map(i=>[edge.pts[i],-edge.pts[i+2],edge.pts[i+1]])
    ribbon(m,path(c,10),width,edge.kind==='power'?[.65,.13,.4]:[.05,.4,.72],[1,1,1])
  }
  const plans=options.editOnly
    ?editing.id?visiblePlans({...s,plan:{features:[editing]}},options):[editing]
    :visiblePlans(s,options)
  for(const f of plans){
    if(options.buildingPass!==undefined&&options.buildingPass!==!!(f.kind==='pin'&&f.assetRef))continue
    if(!options.editOnly&&editing?.id&&f.id===editing.id)continue
    // Transit has its own shared service renderer in both projections.
    if(f.kind==='transit')continue
    const active=s.selection===f.id
    const color=rgb(s.studioColors?.get(f.id)||(active?'#006858':f.status==='review'?(f.mode==='bridge'?'#6137b5':'#006967'):colors[f.kind]||'#b93d66'))
    if(f.kind==='pin'){
      if(options.modeled?.has(f.id))continue
      const {outline,base,top}=pinEnvelope(city,f,zoom)
      m.box(outline,base,top,active||!f.assetRef?.lotCells?color:[.95,.83,.57])
      if(f.assetRef?.frontageOffsetM)
        ribbon(m,outline.slice(0,2).map(([x,y])=>[x,y,top+.3]),Math.min(3,width),[1,.7,.17])
      continue
    }
    const lines=f.cubics?.length?f.cubics.map(c=>path(c,10)): [f.kind==='area'?[...f.points,f.points[0]]:f.points]
    const weight=width*(active?2.1:1.35)
    for(const pts of lines){
      if(f.mode==='bridge')bridge(m,pts.map(point),weight,color)
      else ribbon(m,pts.map(point),weight,color,[1,1,1])
    }
    if(f.kind==='road'&&f.category==='freeway'){
      const line=lines.flat(),j=Math.floor(line.length/2)
      const a=line[j-1],b=line[j]
      const len=a&&b&&distance(a,b)
      if(len>width*.08){
        const u=[(b[0]-a[0])/len,(b[1]-a[1])/len],n=[-u[1],u[0]]
        const p=point(b),h=p[2]+.2
        for(const [k,c] of [[4.2,[1,1,1]],[3,color]]){
          const left=offset(p,u,-width*k*.65,h)
          m.tri(offset(left,n,-width*k*.62,h),offset(p,u,width*k,h),offset(left,n,width*k*.62,h),c)
        }
      }
    }
  }
  return m.result()
}
