import {services,linesFor,showLine,stopPoints,stopGroups} from '/transit.mjs'

const images=new Map()
function symbol(type,redraw){
  if(!images.has(type)){
    const img=new Image()
    img.onload=redraw
    img.src='/icons/'+services[type][1]+'.svg'
    images.set(type,img)
  }
  return images.get(type)
}
function segmentKey(a,b){
  const x=a.map(Math.round).join(','),y=b.map(Math.round).join(',')
  return x<y?x+'|'+y:y+'|'+x
}
function pathOf(f,screen,shared){
  const path=new Path2D()
  if(f.curves){
    for(const c of f.curves){path.moveTo(...screen(c[0]));path.bezierCurveTo(...c.slice(1).flatMap(screen))}
    return path
  }
  for(let i=1;i<f.points.length;i++){
    const a=f.points[i-1],b=f.points[i],list=shared.get(segmentKey(a,b))
    const [x,y]=screen(a),[u,v]=screen(b),d=Math.hypot(u-x,v-y)||1
    const off=(list.indexOf(f.id)-(list.length-1)*.5)*5*(x<u||x===u&&y<v?1:-1)
    const dx=(v-y)*off/d,dy=(x-u)*off/d
    if(i===1)path.moveTo(x+dx,y+dy);else path.lineTo(x+dx,y+dy)
    path.lineTo(u+dx,v+dy)
  }
  return path
}
export function drawServices(ctx,s,screen,z,w,h,redraw){
  const l=s.layers,hit=[],boxes=[]
  const onScreen=([x,y])=>x>-30&&x<w+30&&y>-30&&y<h+30
  const canLabel=(x,y,width,height)=>{
    if(x<2||x+width>w-3||y<0||y+height>h-2||boxes.some(([a,b,c,d])=>x<c&&x+width>a&&y<d&&y+height>b))return false
    boxes.push([x,y,x+width,y+height])
    return true
  }
  const candidates=linesFor(s).filter(f=>showLine(s,f))
  const lines=candidates.map(f=>f.id===s.buffer?.id?s.buffer:f)
  const shared=new Map()
  for(const f of lines)if(!f.curves)for(let i=1;i<f.points.length;i++){
    const k=segmentKey(f.points[i-1],f.points[i])
    if(!shared.has(k))shared.set(k,[])
    const list=shared.get(k)
    if(!list.includes(f.id))list.push(f.id)
  }
  ctx.save()
  ctx.letterSpacing='0px';ctx.textBaseline='middle';ctx.textAlign='center';ctx.lineJoin='round';ctx.lineCap='round'
  function stroke(p,col,size,dash=[]){ctx.strokeStyle=col;ctx.setLineDash(dash);ctx.lineWidth=size;ctx.stroke(p)}
  const routes=lines.map(f=>({f,path:pathOf(f,screen,shared),selected:f.id===(s.selection||s.route?.id)})).sort((a,b)=>Number(a.selected)-Number(b.selected))
  for(const {path,selected} of routes)stroke(path,selected?'#172f3a':'#fffffff0',selected?10:8)
  for(const {f,path,selected} of routes){
    ctx.globalAlpha=f.status?s.opacity:1
    const t=f.transport
    stroke(path,t.color,selected?6.5:4.5,f.status==='draft'||f.approximate?[9,5]:f.status==='review'?[3,4]:[])
    ctx.globalAlpha=1
    if(f.status==='review'&&selected&&f.sourceId){
      const original=s.plan.features.find(a=>a.id===f.sourceId)
      if(original){
        const ink=new Path2D()
        original.points.forEach((p,i)=>ink[i?'lineTo':'moveTo'](...screen(p)))
        stroke(ink,'#b33871',2,[3,4])
      }
    }
    hit.push({route:f,path})
  }
  const grouped=stopGroups(lines.flatMap(stopPoints).filter(p=>onScreen(screen(p.point))),screen,Math.max(8,Math.min(16,z*36)))
  if(l.stops){
    for(const group of grouped){
      const {x,y}=group,n=group.lines.size,transfer=n>1
      if(!transfer&&z<.105&&!l.reach&&!s.isolate)continue
      const r=transfer?6:3.8
      if(l.reach){
        const circle=new Path2D();circle.arc(x,y,400*z,0,Math.PI*2)
        ctx.fillStyle='#2077950b';ctx.fill(circle);stroke(circle,'#22607b50',1,[3,4])
      }
      const p=new Path2D();p.arc(x,y,r,0,Math.PI*2)
      ctx.fillStyle='#fffdf3';ctx.fill(p);stroke(p,transfer?'#112d37':group.members[0].line.transport.color,2.1)
      if(transfer){
        const center=new Path2D();center.arc(x,y,2,0,Math.PI*2);ctx.fillStyle='#112d37';ctx.fill(center)
      }
      hit.push({group,x,y});boxes.push([x-r,y-r,x+r,y+r])
    }
  }
  if(l.names){
    for(const {f} of routes){
      ctx.font='bold 11px "Segoe UI",sans-serif'
      const t=f.transport,code=t.code.slice(0,10),width=ctx.measureText(code).width+14
      for(const point of f.points){
        const [x,y]=screen(point)
        if(!canLabel(x-width/2,y-29,width,19))continue
        const p=new Path2D();p.roundRect(x-width/2,y-29,width,19,5)
        ctx.fillStyle=t.color;ctx.fill(p);stroke(p,'white',1.8)
        const rgb=t.color.slice(1).match(/../g).map(v=>parseInt(v,16))
        ctx.fillStyle=rgb[0]*.3+rgb[1]*.59+rgb[2]*.11>153?'#102c31':'white'
        ctx.fillText(code,x,y-20);break
      }
    }
    ctx.font='600 11px "Segoe UI", sans-serif'
    ctx.textAlign='left'
    if(l.stops)for(const g of grouped.sort((a,b)=>b.lines.size-a.lines.size)){
      if(z<.3&&g.lines.size<2&&!s.isolate)continue
      const name=g.members[0].name.slice(0,38),width=ctx.measureText(name).width+5
      for(const [x,y] of [[g.x+9,g.y-10],[g.x-width-9,g.y-10],[g.x+9,g.y+10]]){
        if(!canLabel(x,y-8,width,16))continue
        ctx.lineWidth=3.4;ctx.setLineDash([]);ctx.strokeStyle='#fffef4';ctx.strokeText(name,x,y)
        ctx.fillStyle='#193840';ctx.fillText(name,x,y);break
      }
    }
  }
  const plans=s.plan.features.filter(f=>f.kind==='pin'&&f.service&&l[f.status]&&(!f.author||f.author!=='legacy'||l.legacy)).map(f=>({id:f.id,point:s.buffer?.id===f.id?s.buffer.points[0]:f.points[0],service:f.service,name:f.name,feature:f}))
  const drawn=new Set()
  for(const p of [...plans,...s.city.markers]){
    if(s.isolate||!l.facilities||l['svc_'+p.service]===false)continue
    const [x,y]=screen(p.point)
    if(!onScreen([x,y]))continue
    const key=Math.floor(x/18)+'/'+Math.floor(y/18)
    if(!p.feature&&drawn.has(key)&&z<1)continue
    drawn.add(key)
    const r=z<.1&&!p.feature?4:10
    const circle=new Path2D();circle.arc(x,y,r,0,Math.PI*2)
    ctx.fillStyle='#fffff9';ctx.fill(circle);stroke(circle,services[p.service][2],2.4,p.feature?.status==='draft'?[4,3]:[])
    if(r>5){
      const img=symbol(p.service,redraw)
      if(img.complete&&img.naturalWidth)ctx.drawImage(img,x-6.5,y-6.5,13,13)
    }
    if(l.names&&z>.65&&!p.feature){
      ctx.textAlign='left';ctx.font='600 11px "Segoe UI",sans-serif'
      const name=p.name.slice(0,36)
      if(canLabel(x+13,y-8,ctx.measureText(name).width+3,16)){
        ctx.setLineDash([]);ctx.lineWidth=3;ctx.strokeStyle='#fffef6';ctx.strokeText(name,x+13,y)
        ctx.fillStyle='#294341';ctx.fillText(name,x+13,y)
      }
    }
    hit.push({place:p,x,y})
  }
  ctx.restore()
  return hit
}
