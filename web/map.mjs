import {paintBlock} from './block.mjs'
import {boundaryReading,boundaryTarget,draftSurface} from './lot-drawing.mjs'
import {drawBuildingPins,paintReadout} from './pins.mjs'
import {evaluate} from '/geometry/curves.mjs'
import {terrainPreview,routeTargets} from '/route-drawing.mjs'
import {pickPin,pinControl} from './pin-picking.mjs'
import {footprint} from '/asset-pin.mjs'
import {prepareNetwork,paintNetwork,hitDeck} from './network.mjs'
import {drawPath,areaAnchor} from './canvas.mjs'
import {paintGuide} from './overlay.mjs'
import {colors,filterScene} from '/scene.mjs'
export {colors}
import {cubicOf,sample,extents,featureBounds,intersects} from '/spatial.mjs'
import {zoningGuide} from './zone-grid.mjs'
import {zoningRuns,zoneAt,runCorners,networkHalfWidth} from '/zoning.mjs'
import {drawServices} from './transport.mjs'
import {lotOutline} from '/transit.mjs'
export const zoneColors={residential:'#63a761',commercial:'#458ec9',industrial:'#dc9c38',office:'#946ac2',other:'#9c8674'}
const clamp=(v,l,h)=>Math.max(l,Math.min(v,h))
const dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1])
export const units=n=>n>=1000?(n/1000).toFixed(2)+' km':Math.round(n)+' m'
export const display=f=>!['declined','archived'].includes(f.status)
export function controls(f){
  if(!f.cubics)return f.points.map((p,i)=>({p,i,j:null}))
  return f.cubics.flatMap((c,i)=>c.map((p,j)=>({p,i,j})).slice(i?1:0))
}
export function moveHandle(f,{i,j,p},q){
  if(j===null){f.points[i]=q;return}
  const c=f.cubics,delta=q.map((x,k)=>x-p[k])
  const shift=(a,b)=>{c[a][b]=c[a][b].map((x,k)=>x+delta[k])}
  if(j===0)shift(i,1)
  if(j===3){shift(i,2);if(c[i+1]){c[i+1][0]=q;shift(i+1,1)}}
  c[i][j]=q
  f.points=[c[0][0],...c.map(s=>s[3])]
}
// Software fallback for the guide, graphics resets and browsers without WebGL.
function relief(city,layers){
  const a=document.createElement('canvas'),n=Math.min(2048,city.terrain.width)
  a.width=a.height=n
  const ctx=a.getContext('2d'),im=ctx.createImageData(n,n),data=im.data
  const {minX,maxX,minZ,maxZ}=city.bounds,dx=(maxX-minX)/n,dy=(maxZ-minZ)/n
  let prev=new Float32Array(n)
  for(let j=0;j<n;j++){
    let left=0
    for(let i=0;i<n;i++){
      const x=minX+dx*(i+.5),y=-maxZ+dy*(j+.5),k=(j*n+i)*4
      const h=sample(city,'terrain',x,y),depth=layers.water?sample(city,'water',x,y):0
      if(depth>.10){
        const d=Math.min(1,Math.sqrt(depth/12))
        data[k]=175-77*d;data[k+1]=211-44*d;data[k+2]=210-30*d
      }else{
        const high=layers.relief?clamp((h-city.seaLevel-2)/39,0,1):0
        const shade=layers.relief&&i&&j?clamp((h*2-left-prev[i])*5,-25,20):0
        const c=layers.contours&&i&&j&&(Math.floor(h/5)!==Math.floor(prev[i]/5)||Math.floor(h/5)!==Math.floor(left/5))?32:0
        data[k]=239-high*51+shade-c;data[k+1]=236-high*24+shade-c;data[k+2]=218-high*41+shade-c
      }
      data[k+3]=255;left=prev[i]=h
    }
  }
  ctx.putImageData(im,0,0);return a
}
export function makeMap(canvas,state){
  const ctx=canvas.getContext('2d'),cam={x:0,y:0,z:1}
  let pinHits=[]
  let network,decks=[]
  let w,h,dpr,pending=false,raster,edges=[],visible=[],hitList=[],serviceHits=[],lots=[],lotHits=[]
  const world=([x,y])=>state.orbiting?state.projection.view().world([x,y]):[cam.x+(x-w/2)/cam.z,cam.y+(y-h/2)/cam.z]
  const screen=([x,y])=>state.orbiting?state.projection.view().screen([x,y]):[(x-cam.x)*cam.z+w/2,(y-cam.y)*cam.z+h/2]
  const cells=zoningGuide({runCorners,intersects,cubicOf,networkHalfWidth})
  function resize(){
    w=canvas.clientWidth;h=canvas.clientHeight;dpr=Math.min(devicePixelRatio,2)
    canvas.width=w*dpr;canvas.height=h*dpr;redraw()
  }
  new ResizeObserver(resize).observe(canvas)
  resize()
  let zoneGroups
  function drawZones(){
    if(!zoneGroups){
      zoneGroups={}
      for(const {points,zone} of zoningRuns(state.city.zoning)){
        const kind=Object.hasOwn(zoneColors,zone.kind)?zone.kind:'other'
        const g=zoneGroups[kind]??=new Path2D()
        points.forEach((p,i)=>g[i?'lineTo':'moveTo'](...p))
        g.closePath()
      }
    }
    ctx.save()
    ctx.translate(...screen([0,0]));ctx.scale(cam.z,cam.z)
    for(const [kind,g] of Object.entries(zoneGroups)){
      if(state.layers['zone_'+kind]===false)continue
      ctx.fillStyle=zoneColors[kind]+'ac';ctx.fill(g)
    }
    ctx.restore()
  }
  function init(){
    zoneGroups=null
    lots=state.city.places.flatMap((p,i)=>{
      const points=lotOutline(p)
      return points?[{feature:{kind:'area',points},bounds:extents(points),place:{id:'place-'+i,point:[p.pos[0],-p.pos[2]],name:p.prefab||'Building',service:p.service,source:p}}]:[]
    })
    edges=state.city.network.concat(state.city.channels,state.city.paths,state.city.utilities).map((e,i)=>{
      const c=cubicOf(e)
      return {...e,id:'base-'+i,cubics:[c],bounds:extents(c),rail:e.kind==='rails'}
    })
    network=prepareNetwork(edges)
    decks=[]
    raster=null;redraw()
  }
  function fit(box,pad=1.17,shift=false){
    state.clearHover?.()
    const [x0,y0,x1,y1]=box,offset=shift&&w>650?(state.blockPick?354:315):0
    const minimum=state.blockPick?50:300
    const size=state.orbiting?Math.hypot(x1-x0,y1-y0):0
    cam.z=clamp(Math.min((w-offset)/Math.max(size,x1-x0,minimum),h/Math.max(size,y1-y0,minimum))/pad,.018,state.blockPick?7:5)
    cam.x=(x0+x1)/2;cam.y=(y0+y1)/2
    if(state.orbiting)state.projection.pan(-offset/2,0)
    else cam.x+=offset/2/cam.z
    redraw()
  }
  function zoom(k,p=[w/2,h/2]){
    state.clearHover?.()
    const a=world(p);cam.z=clamp(cam.z*k,.018,state.orbiting?32:7)
    const b=world(p);cam.x+=a[0]-b[0];cam.y+=a[1]-b[1];redraw()
  }
  function redraw(){state.drawModel?.();if(!pending){pending=true;requestAnimationFrame(draw)}}
  const drawingLots=()=>state.orbiting&&state.blockPick?.drawing&&!state.buffer
  const ink=draftSurface(canvas,drawingLots,layer=>{
    layer.setTransform(dpr,0,0,dpr,0,0)
    layer.lineJoin='round';layer.lineCap='round'
    paintBlock(layer,state,state.projection.view().screen)
    if(state.gridHit)dot(state.gridHit,'#6744ad',5,'white',layer)
    paintBoundary(layer)
  },redraw)
  function redrawDraft(){
    if(!pending)ink.redrawDraft()
  }
  function path(f){return drawPath(f,screen)}
  function draftPath(){
    const {ink,tool,areaCursor}=state
    return path({kind:tool,points:areaCursor?[...ink,areaCursor]:ink})
  }
  function paintBoundary(target=ctx){
    const points=boundaryTarget(state)
    if(!points?.length)return
    const cursor=state.areaCursor??state.blockPick?.cursor
    let reading=state.boundaryFeedback
    if(!reading&&cursor&&dist(cursor,points[0])>.05&&dist(cursor,points.at(-1))>.05){
      reading=boundaryReading([...points,cursor])
    }
    if(!reading)return
    if(reading.invalid)stroke(path({kind:'area',points:cursor?[...points,cursor]:points}),'#c03828',2,[5,3],target)
    paintReadout(target,screen(reading.point),reading.label,reading.invalid)
  }
  function pan(dx,dy){state.clearHover?.();cam.x-=dx/cam.z;cam.y-=dy/cam.z;redraw()}
  function stroke(p,color,width,dash=[],target=ctx){
    target.strokeStyle=color;target.lineWidth=width;target.setLineDash(dash);target.stroke(p)
  }
  function line(a,b,color,width,dash){const p=new Path2D();p.moveTo(...screen(a));p.lineTo(...screen(b));stroke(p,color,width,dash)}
  function dot(q,color,size,outline='white',target=ctx){
    const p=new Path2D();p.arc(...screen(q),size,0,2*Math.PI);target.fillStyle=color;target.fill(p);stroke(p,outline,1.6,[],target)
  }
  function label(q,s,color,size=12,space=0){
    const [x,y]=screen(q)
    ctx.font='600 '+size+'px "Segoe UI", sans-serif';ctx.textAlign='center';ctx.letterSpacing=space+'px'
    ctx.lineWidth=3.5;ctx.strokeStyle='#fafbf1dc';ctx.strokeText(s,x,y);ctx.fillStyle=color;ctx.fillText(s,x,y)
  }
  // In perspective, projecting four controls then drawing a screen Bezier
  // cuts across terrain. Sample in metres and project the actual alignment.
  function routePath(cubics){
    if(!state.orbiting)return path({cubics})
    const p=new Path2D()
    p.moveTo(...screen(cubics[0][0]))
    for(const c of cubics){
      const length=dist(c[0],c[1])+dist(c[1],c[2])+dist(c[2],c[3])
      const n=clamp(Math.ceil(length/12),12,180)
      for(let i=1;i<=n;i++)p.lineTo(...screen(evaluate(c,i/n)))
    }
    return p
  }
  function routeSnap(pixel,raw){
    const {tool,alignment:draft,city}=state
    const view=state.orbiting?state.projection.view():null
    // Match the saved deck lift in baseMesh. A visible upper deck must
    // not compete at its ground shadow when viewed from the side.
    const project=view?(q,h)=>view.screen(q,h==null?undefined:h+.55):screen
    const targets=routeTargets(pixel,raw,project,q=>sample(city,'terrain',...q))
    if(draft.points.length>2)targets.plan(draft.points[0])
    if(state.opacity)for(const [f] of hitList)if(f.kind===tool&&f.snapshot===city.id){
      targets.plan(f.points[0],f.mode);targets.plan(f.points.at(-1),f.mode)
    }
    const kind=tool==='rail'?'rails':'roads'
    if(state.layers[kind])for(const e of visible)if(e.kind===kind){
      targets.saved(e.cubics[0][0],e.pts[1],e.nodes?.[0])
      targets.saved(e.cubics[0][3],e.pts[10],e.nodes?.[1])
    }
    return targets.resolve()
  }
  // Draft segments are immutable. Keep grade spans in map coordinates so
  // moving the pointer or orbiting does not resample the whole route.
  const gradeCache=new WeakMap()
  function paintGrades(curves,segment,length){
    const {tool,city}=state
    const paths={steep:new Path2D(),unknown:new Path2D()}
    function add(curve,metres){
      let report=gradeCache.get(curve)
      if(!report){
        report=terrainPreview(curve,tool,(x,y)=>sample(city,'terrain',x,y),metres)
        gradeCache.set(curve,report)
      }
      for(const key of ['steep','unknown'])for(const span of report[key]){
        paths[key].moveTo(...screen(span[0]))
        for(let i=1;i<span.length;i++)paths[key].lineTo(...screen(span[i]))
      }
      return report
    }
    for(const curve of curves)add(curve)
    const current=segment&&add(segment,length)
    stroke(paths.unknown,'#57535f',4,[2,4])
    stroke(paths.steep,'#c1371d',4)
    return current
  }
  function paintRoute(){
    const {alignment:draft,routePreview:preview,tool,city}=state
    const {next,point,snap,error,warning}=preview??{}
    const segment=next?.cubics.length>draft.cubics.length?next.cubics.at(-1):null
    const start=draft.points.at(-1)
    if(draft.cubics.length){
      const p=routePath(draft.cubics)
      stroke(p,'white',7);stroke(p,colors[tool],3.5)
    }
    if(segment){
      const p=routePath([segment])
      stroke(p,'white',6);stroke(p,'#087965',3,[8,4])
    }
    const length=segment?next.length-draft.length:0
    const grades=paintGrades(draft.cubics,segment,length)
    const guide=(a,b)=>line(a,b,'#164f50',1.7,[4,3])
    if(start){
      const chain=[start,...draft.handles]
      if(point&&(!segment||draft.handles.length))chain.push(point)
      for(let i=1;i<chain.length;i++)guide(chain[i-1],chain[i])
      if(segment&&state.routeMode==='continuous'&&!draft.handles.length){
        guide(start,segment[1]);guide(segment[2],point)
        for(const q of segment.slice(1,3))dot(q,'#ffbd71',4,'#164f50')
      }
    }
    for(const q of draft.points)dot(q,'#204b51',4)
    for(const q of draft.handles)dot(q,'#ffbd71',5,'#164f50')
    if(!point)return
    dot(point,error?'#c03828':warning?'#ffbd71':snap?'#007968':next?.handles.length?'#ffbd71':'white',snap?7:5,'#164f50')
    const height=sample(city,'terrain',...point)
    const info=warning?[warning]:snap?['Snap · Alt to release']:[]
    if(segment){
      const from=sample(city,'terrain',...start)
      info.push(units(length))
      if(height!=null&&from!=null&&length>.1)info.push('Avg grade '+((height-from)*100/length).toFixed(1)+'%')
      if(grades.peak!=null){
        const peak=(grades.coarse?'~':'')+grades.peak.toFixed(1)+'%'
        info.push('Peak '+peak+(grades.steep.length?' (limit '+grades.limit+'%)':''))
      }
      if(grades.unknown.length)info.push('Terrain incomplete')
    }
    if(height!=null&&(!start||segment))info.push('Ground '+height.toFixed(1)+' m')
    if(error||info.length)paintReadout(ctx,screen(point),error||info.join(' · '),!!(error||grades?.steep.length))
  }
  function inspection(z,buffer){
    if(state.siteOutline){
      const p=path({kind:'area',points:state.siteOutline})
      ctx.fillStyle='#efae3255';ctx.fill(p);stroke(p,'#3e3930',2.4,[6,3])
    }
    for(const n of state.topo?.junctions||[])dot(n.point,'#1a7368',4)
    for(const n of state.topo?.issues||[])if(n.point)dot(n.point,'#d45226',5)
    for(const c of state.topo?.intersections?.crossings||[])dot(c.point,c.status==='separated'?'#1a7368':'#ac3643',4)
    if(state.region&&!buffer){
      const {bounds:[x,y,r,b],terrain,access,id}=state.region
      if(!id)stroke(path({kind:'area',points:[[x,y],[r,y],[r,b],[x,b]]}),'#125a51',2,[6,4])
      for(const [point,text,color] of [[terrain.low,'Low','#236bac'],[terrain.high,'High','#9a4722'],[access.road?.point,'Road','#145c54'],[access.rail?.point,'Rail','#754789']]){
        if(!point)continue
        dot(point,color,5);label([point[0],point[1]-12/z],text,color)
      }
    }
    if(state.audit&&!buffer){
      const a=state.audit
      for(const key of ['left','right'])if(a.samples.length>1)
        stroke(path({points:a.samples.map(q=>q[key])}),'#184954',1.4,[5,4])
      for(const q of a.spans)stroke(path({points:[q.from,q.to]}),q.straight&&q.complete?'#126652':'#cc3615',2)
      for(const q of a.issues)dot(q.point,'#cc3615',5)
    }
  }
  function viewBounds(){
    return state.orbiting?state.projection.bounds():[...world([0,0]),...world([w,h])]
  }
  function overlay3D(z){
    const {city,layers:l,projection,buffer}=state
    const [x,y,r,t]=viewBounds(),margin=60/z
    const box=[x-margin,y-margin,r+margin,t+margin]
    decks=[];lotHits=[];hitList=[]
    visible=edges.filter(e=>l[e.kind]&&intersects(e.bounds,box))
    for(const edge of visible){
      edge.path=projection.deckPath(edge)??path(edge)
      if(edge===state.base)stroke(edge.path,'#168cb9',5)
    }
    if(l.lots)for(const lot of lots)if(intersects(box,lot.bounds))lotHits.push({path:path(lot.feature),place:lot.place})
    const features=projection.plans()
    const pins=[]
    for(const f of features){
      if(f.assetRef){
        pins.push(buffer?.id===f.id?buffer:f)
      }else if(f.kind!=='transit')hitList.push([f,path(f)])
    }
    if(buffer?.assetRef&&!buffer.id)pins.push(buffer)
    if(l.zoning&&city.zoning&&z>.2)for(const {points,zone} of zoningRuns(city.zoning)){
      if(l['zone_'+zone.kind]===false||!intersects(box,extents(points)))continue
      ctx.fillStyle=(zoneColors[zone.kind]||zoneColors.other)+'66';ctx.fill(path({points,kind:'area'}))
    }
    serviceHits=drawServices(ctx,{...state,plan:{...state.plan,features}},screen,z,w,h,redraw)
    inspection(z,buffer)
    if(state.trace)for(const item of state.trace.path){
      const edge=edges[Number(item.id.slice(5))]
      stroke(projection.deckPath(edge)??path(edge),'#167865',4)
    }
    if(state.alignment)paintRoute()
    else if(state.ink.length){
      const p=draftPath()
      stroke(p,'white',6);stroke(p,colors[state.tool]||'#294543',3)
      for(const q of state.ink)dot(q,'#204b51',4)
    }
    if(buffer){
      const p=buffer.cubics?routePath(buffer.cubics):path(buffer);stroke(p,'white',6);stroke(p,'#007968',3)
      for(const c of buffer.cubics||[])for(const [a,b] of [[0,1],[2,3]])line(c[a],c[b],'#2c6663',1.5,[3,3])
      for(const {p,j} of controls(buffer))dot(p,j===1||j===2?'#ffbd71':'#fff',5,'#0e514b')
    }
    // Resolve camera and canvas dimensions once, not for every cell corner.
    cells.paint(ctx,state,projection.view().screen,box,z,w,h)
    pinHits=drawBuildingPins(ctx,state,screen,pins)
    ink.sync()
    if(drawingLots())return
    paintBlock(ctx,state,screen)
    if(state.gridHit)dot(state.gridHit,'#6744ad',5)
    paintBoundary()
  }
  function paintTerrain(city,layers){
    const b=city.bounds,[left,top]=screen([b.minX,-b.maxZ])
    const width=(b.maxX-b.minX)*cam.z,height=(b.maxZ-b.minZ)*cam.z
    // Hover and editing repaint the vector overlay frequently. Only redraw
    // the base when the camera, layers or source change. Keep one viewport.
    const key=[w,h,cam.x,cam.y,cam.z,layers.relief,layers.water,layers.contours].join()
    if(!raster?.fallback&&raster?.key!==key){
      const surface=state.flatTerrain?.(w,h)
      if(surface){
        const image=raster?.image??document.createElement('canvas')
        if(image.width!==surface.width)image.width=surface.width
        if(image.height!==surface.height)image.height=surface.height
        image.getContext('2d',{alpha:false}).drawImage(surface,0,0)
        raster={image,key}
      }else raster={image:relief(city,layers),fallback:true}
    }
    if(raster.fallback)return ctx.drawImage(raster.image,left,top,width,height)
    ctx.save()
    ctx.beginPath();ctx.rect(left,top,width,height);ctx.clip()
    ctx.drawImage(raster.image,0,0,w,h)
    ctx.restore()
  }
  function draw(){
    pending=false
    if(!state.city||!w||!h)return
    const {city,layers:l,plan,selection,buffer}=state,z=cam.z
    ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h)
    ctx.lineJoin='round';ctx.lineCap='round'
    pinHits=[]
    if(state.orbiting)return overlay3D(z)
    ink.sync()
    const box=[...world([-30,-30]),...world([w+30,h+30])]
    paintTerrain(city,l)
    if(l.districts)for(const district of city.districts){
      const ring=path(district)
      ctx.fillStyle='#a3bc5224';ctx.fill(ring)
      stroke(ring,'#596834',1.7,[8,4])
    }
    if(l.zoning&&city.zoning)drawZones()
    lotHits=[]
    if(l.lots)for(const lot of lots)if(intersects(box,lot.bounds)){
      const p=path(lot.feature)
      ctx.fillStyle=lot.place.service?'#b4bdb7aa':'#b0a99266';ctx.fill(p)
      if(z>.16)stroke(p,'#767a725e',.8)
      lotHits.push({path:p,place:lot.place})
    }
    const walking=e=>l.walk&&(e.pedestrian||e.kind==='walk'||e.kind==='shared')
    const cycling=e=>l.cycle&&(e.cycle||e.kind==='cycle'||e.kind==='shared')
    visible=edges.filter(e=>(l[e.kind]||walking(e)||cycling(e))&&intersects(e.bounds,box))
    const waterways=new Path2D()
    for(const e of visible){
      e.path=path(e)
      if(e.kind==='waterways'&&l.waterways)waterways.addPath(e.path)
    }
    stroke(waterways,'#266882a8',1.6,[7,6])
    decks=paintNetwork(ctx,network,l,visible,screen,z,box)
    if(l.walk||l.cycle)for(const e of visible){
      if(cycling(e))stroke(e.path,'#087960',Math.max(2.2,z*4))
      if(walking(e))stroke(e.path,cycling(e)?'#f5f9db':'#98591f',Math.max(1.6,z*2.5),[2,4])
    }
    if(l.pipe||l.power)for(const e of visible){
      if(e.kind==='pipe')stroke(e.path,e.contents==='sewage'?'#72482f':'#006885',2.5,[8,3])
      if(e.kind==='power'){
        stroke(e.path,'#99366a',e.voltage==='high'?2.4:1.7,e.form==='cable'?[5,4]:[])
        if(z>.18&&e.form==='overhead')for(const p of [e.cubics[0][0],e.cubics[0][3]])dot(p,'#99366a',2.8)
      }
    }
    if(l.tracks)for(const e of visible)if(e.tram)stroke(e.path,'#5c5293',Math.max(1.8,z*4),[4,2])
    if(l.names&&city.cityName.toLowerCase().includes('cheboygan')&&z<.65){
      for(const [x,y,t] of [[0,-5260,'LAKE HURON'],[2950,-4200,'DUNCAN BAY'],[-650,5380,'MULLETT LAKE']])label([x,y],t,'#295d70',13,3)
    }
    if(state.comparison){
      const a=state.comparison
      for(const d of a.differences){
        if(!intersects(box,d.bounds))continue
        const p=path(d)
        if(a.differences[a.index]===d)stroke(p,'#ffdc5a',9)
        if(d.side==='save')stroke(p,'#175fc4',3.2)
        else stroke(p,'#a3276c',3.5,[6,4])
      }
    }
    if(state.guide){
      ctx.globalAlpha=state.opacity
      const items=filterScene(plan,l,l.names).features.filter(f=>intersects(box,featureBounds(f)))
      paintGuide(ctx,items,screen,w,h)
      ctx.globalAlpha=1
      drawScale(z)
      return
    }
    const inView=f=>intersects(box,f.assetRef?.lotCells?extents(footprint(f)):featureBounds(f))
    const pins=[]
    const items=plan.features.filter(f=>f.kind!=='transit'&&display(f)&&l[f.status]&&(!f.service||l.facilities&&l['svc_'+f.service]!==false)&&(f.author!=='legacy'||l[f.category==='former'?'former':'legacy'])&&inView(f))
    hitList=[]
    ctx.globalAlpha=state.opacity
    for(let f of [...items.filter(s=>s.id!==selection),...items.filter(s=>s.id===selection)]){
      const sel=f.id===selection
      if(buffer&&sel)f=buffer
      if(f.assetRef){
        if(l.buildings!==false)pins.push(f)
        continue
      }
      const p=path(f),col=f.category==='former'?'#79655a':colors[f.status==='review'?'review':f.kind]
      if(f.kind==='area'||f.kind==='pin'){ctx.fillStyle=col+(f.kind==='pin'?'':'33');ctx.fill(p)}
      if(sel)stroke(p,'#ffffffdd',8)
      if(f.kind==='pin')dot(f.points[0],col,sel?8:6)
      else stroke(p,col,sel?4:3,f.status==='draft'&&f.kind!=='sketch'?[8,4]:f.mode==='tunnel'?[3,5]:[])
      if(sel&&f.status==='review'&&f.sourceId){
        const original=plan.features.find(a=>a.id===f.sourceId)
        if(original)stroke(path(original),'#ae346b',2,[4,6])
      }
      hitList.push([f,p])
      if(sel||l.names&&(f.kind==='pin'||f.kind==='area'&&z>.25)){
        const [x,y,r,s]=featureBounds(f)
        label(f.kind==='area'?areaAnchor(f.points):[(x+r)/2,y-13/z],f.name.slice(0,52),col)
      }
      if(sel&&!buffer)for(const issue of f.analysis?.issues||[])dot(issue.point,'#cc3615',5)
    }
    ctx.globalAlpha=1
    serviceHits=drawServices(ctx,state,screen,z,w,h,redraw)
    inspection(z,buffer)
    if(buffer?.assetRef&&!buffer.id)pins.push(buffer)
    pinHits=drawBuildingPins(ctx,state,screen,pins)
    const pts=state.ink
    if(state.alignment)paintRoute()
    else if(pts.length){
      const p=draftPath()
      stroke(p,'#ffffffe0',6);stroke(p,colors[state.tool]||'#294543',3)
      if(state.tool!=='sketch')for(const q of pts)dot(q,'#204b51',4)
    }
    if(buffer){
      if(!buffer.id&&buffer.cubics){
        const p=routePath(buffer.cubics);stroke(p,'white',6);stroke(p,'#007968',3)
      }
      for(const c of buffer.cubics||[])for(const [a,b] of [[0,1],[2,3]])line(c[a],c[b],'#2c6663',1.5,[3,3])
      for(const {p,j} of controls(buffer))dot(p,j===1||j===2?'#ffbd71':'#fff',5,'#0e514b')
    }
    if(state.trace){
      const route=new Path2D()
      for(const step of state.trace.path)route.addPath(path(edges[Number(step.id.slice(5))]))
      stroke(route,'#fffef9',9)
      stroke(route,'#167865',5)
      for(const step of state.trace.path)if(step.entry?.degree>=3)dot(step.entry.point,'#167865',4)
      stroke(path(edges[Number(state.trace.toId.slice(5))]),'#d46b22',6)
      if(state.trace.largestTurn)dot(state.trace.largestTurn.point,'#d46b22',5)
    }
    if(state.base)stroke(path(state.base),'#1981bb',5)
    const selected=buffer??plan.features.find(f=>f.id===selection)
    if(selected&&['rail','road','sketch'].includes(selected.kind)){
      const a=selected.cubics?.[0]?.[0]??selected.points[0],b=selected.cubics?.at(-1)?.[3]??selected.points.at(-1)
      if(dist(screen(a),screen(b))>34){
        label([a[0],a[1]+22/z],'Start','#154947')
        label([b[0],b[1]+22/z],'End','#154947')
      }
    }
    cells.paint(ctx,state,screen,box,z,w,h)
    paintBlock(ctx,state,screen)
    if(state.gridHit)dot(state.gridHit,'#6744ad',5)
    paintBoundary()
    drawScale(z)
  }
  function drawScale(z){
    const metres=[1,2,5,10,20,50,100,200,500,1000,2000,5000,10000].find(m=>m*z>65)||10000
    const scale=document.querySelector('#scale span');scale.style.width=metres*z+'px';scale.textContent=units(metres)
  }
  function networkUnderPointer(p){
    let hit=hitDeck(ctx,decks,p,cam.z)
    for(const width of [2,5,9,15]){
      if(hit)break
      ctx.lineWidth=width
      hit=visible.find(e=>['roads','rails'].includes(e.kind)&&ctx.isPointInStroke(e.path,...p))
      if(hit)break
    }
    return hit||visible.find(e=>{
      if(!(e.drawWidth>15)||!state.layers[e.kind])return false
      ctx.lineWidth=e.drawWidth
      return ctx.isPointInStroke(e.path,...p)
    })
  }
  function hitRail(p){
    ctx.save();ctx.setTransform(1,0,0,1,0,0);ctx.setLineDash([])
    const rails=visible.filter(e=>e.rail&&e.path)
    let hit
    for(const width of [3,7,11,17]){
      ctx.lineWidth=width
      hit=rails.find(e=>ctx.isPointInStroke(e.path,...p))
      if(hit)break
    }
    ctx.restore()
    return hit
  }
  function pinsInRect(x,y,w,h){
    return pinHits.filter(p=>p.x>=x-16&&p.x<=x+w+16&&p.y>=y-16&&p.y<=y+h+16).length
  }
  function hitPin(p,edit=false){
    if(edit)return pinControl(state,pinHits,p)
    if(state.buffer||state.layers.buildings===false||!state.opacity)return
    if(state.orbiting&&!state.projection.showInk)return
    return pickPin(pinHits,p,state.orbiting?state.projection.view():null)
  }
  function hit(p){
    const marker=hitPin(p)
    if(marker)return {feature:marker.pin}
    ctx.save();ctx.setTransform(1,0,0,1,0,0);ctx.lineWidth=15;ctx.setLineDash([])
    const hit=serviceHits.slice().reverse().find(i=>i.path?ctx.isPointInStroke(i.path,...p):dist(p,[i.x,i.y])<11)
    const f=hitList.slice().reverse().find(([f,path])=>ctx.isPointInStroke(path,...p)||f.kind==='area'&&ctx.isPointInPath(path,...p))
    const e=networkUnderPointer(p)||visible.slice().reverse().find(e=>{ctx.lineWidth=15;return ctx.isPointInStroke(e.path,...p)})
    const lot=lotHits.find(l=>ctx.isPointInPath(l.path,...p))
    ctx.restore()
    if(hit?.place?.feature)return {feature:hit.place.feature}
    if(hit?.route?.status)return {feature:hit.route}
    if(!hit&&!f&&!e&&!lot&&state.layers.zoning&&state.city.zoning){
      const zone=zoneAt(state.city.zoning,world(p))
      if(zone&&state.layers['zone_'+zone.kind]!==false)return {zone}
    }
    return hit||(f?{feature:f[0]}:e?{base:e}:lot||{})
  }
  function handle(p){return controls(state.buffer).find(({p:q})=>dist(p,screen(q))<9)}
  return {init,cam,get network(){return network},redraw,redrawDraft,captureDraft:ink.captureDraft,fit,zoom,pan,world,screen,routeSnap,viewBounds,hit,hitPin,pinsInRect,hitRail,handle,cellPoint:q=>cells.near(screen(q)),relief(){raster=null;redraw()}}
}
