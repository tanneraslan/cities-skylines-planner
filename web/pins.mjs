import {footprint,pinTerrain,pinEnvelope} from '/asset-pin.mjs'
import {rotationGrip,editablePin,pinBearing} from './pin-picking.mjs'
import {sharedArt as cache,renderArt,picture} from './art.mjs'
import {$,button,esc} from './controls.mjs'

const lot=a=>a.lotCells?a.lotCells.width+' × '+a.lotCells.depth+' cells':'Lot unknown'
export function showArtwork(s){
  const feature=s.plan.features.find(f=>f.id===s.selection)
  const el=$('#inspector .pinArt')
  if(el&&feature?.assetRef&&!s.city.demo)renderArt(el,feature.assetRef,cache)
}
export function pinDetails(f,s){
  const a=f.assetRef,ground=pinTerrain(s.city,f)
  const info=ground&&!ground.unknown?ground.relief.toFixed(1)+' m relief'+(ground.wet?' · Water detected':''):'Terrain unverified'
  return '<div class="pinDetails">'+(s.city.demo?'':picture)+'<div class="pinMeta"><b>'+lot(a)+'</b><span>'+info+'</span></div>'+
    '<strong>'+esc(a.packageName)+'</strong><small>'+esc(a.assetName)+'</small>'+
    '<details><summary>Placement tips</summary>'+
    '<small>'+(a.frontageOffsetM?'Gold marks the proposed frontage. ':a.lotCells?'Unrotated lot estimate. ':'')+
    (s.orbiting?'Missing models use estimated boxes. ':'')+'Verify placement and access in game.</small>'+
    (a.lotCells?'<small>Drag the building to move it or the gold handle to turn it. Hold Shift to follow the frontage or turn in 15° steps.</small>':'')+
    '</details><details><summary>Asset identifiers</summary><code>'+esc(a.packageId)+' · v'+esc(a.version)+'</code><code>'+esc(a.assetId)+'</code>'+
    button('copyAsset','copy','Copy IDs')+'</details></div>'
}

export function pinLayer(s,all){
  const pins=all.filter(f=>f.assetRef)
  if(!pins.length)return ''
  const on=s.layers.buildings!==false
  return '<section class="pinLayer">'+button('layer-buildings',on?'eye':'eye-off','Building pins · '+pins.length,'line '+(on?'':'off'))+
    button('fitPins','scan','Fit building pins','outline')+'</section>'
}

export function drawBuildingPins(ctx,state,screen,entries){
  const hits=[]
  const view=state.orbiting?state.projection.view():null
  ctx.save()
  ctx.setLineDash([])
  ctx.letterSpacing='0px'
  ctx.globalAlpha=state.opacity
  for(const pin of entries){
    const selected=pin.id===state.selection,hot=pin.id===state.hoverPin
    const a=pin.assetRef,point=pin.points[0]
    const volume=view?(state.projection.pinVolume?.(pin)??pinEnvelope(state.city,pin,view.z)):null
    const [x,y]=view?view.screen(point,volume.top):screen(point)
    if(view&&(!view.inFront(point,volume.top)||x< -20||x>view.width+20||y< -20||y>view.height+20)){
      hits.push({pin,x,y,r:0,markerY:y,...volume})
      continue
    }
    const focus=selected||hot||pin===state.buffer
    const outline=a.lotCells&&(volume?.outline??footprint(pin))
    let corners=outline?.map(p=>view?view.screen(p,volume.top):screen(p))
    let markerY=y
    const size=corners?Math.min(...corners.map(([u,v],i)=>Math.hypot(u-corners.at(i-1)[0],v-corners.at(i-1)[1]))):Infinity
    const r=!focus&&size<23?4:(a.siteNumber>99?14:11)+(focus?2:0)
    if(corners&&(focus||!view&&(size>=26))){
      // At district scale the disc can cover the entire lot. Lift the number
      // and keep both the original center and the number interactive.
      const halfWidth=Math.max(...corners.map(p=>Math.abs(p[0]-x)))
      const halfHeight=Math.max(...corners.map(p=>Math.abs(p[1]-y)))
      if(!view&&focus&&Math.min(halfWidth,halfHeight)<r+4&&halfHeight<48){
        markerY=y+(y<125?1:-1)*(halfHeight+r+7)
        ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x,markerY)
        ctx.strokeStyle='#123e40';ctx.lineWidth=2;ctx.stroke()
      }
      ctx.beginPath();corners.forEach((p,i)=>i?ctx.lineTo(...p):ctx.moveTo(...p));ctx.closePath()
      if(!volume?.surface){ctx.fillStyle=focus?'#196c6550':'#196c6524';ctx.fill()}
      ctx.strokeStyle='#fff';ctx.lineWidth=focus?4:2;ctx.stroke()
      ctx.strokeStyle='#125e58';ctx.lineWidth=focus?2:1;ctx.stroke()
      if(a.frontageOffsetM){
        ctx.beginPath();ctx.moveTo(...corners[0]);ctx.lineTo(...corners[1])
        ctx.lineWidth=focus?4:2;ctx.strokeStyle='#ffb32b';ctx.stroke()
      }
    }else corners=null
    ctx.beginPath();ctx.arc(x,markerY,r,0,Math.PI*2)
    ctx.strokeStyle='#fff';ctx.lineWidth=4;ctx.stroke()
    ctx.fillStyle=selected||hot?'#123e40':pin.status==='accepted'?'#126953':pin.status==='draft'?'#583c83':'#a83e26'
    ctx.fill()
    ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillStyle='white'
    ctx.font='bold 12px "Segoe UI", sans-serif'
    if(r>5)ctx.fillText(String(a.siteNumber??'◆'),x,markerY)
    hits.push({pin,x,y,r,markerY,corners,...volume})
  }
  const active=hits.find(item=>editablePin(state,item.pin))
  const grip=active&&rotationGrip(active,view)
  if(grip)paintGrip(ctx,grip,state.pinDelta??(state.buffer?Math.round(pinBearing(active.pin.assetRef)*10)/10%360+'°':null))
  ctx.restore()
  return hits
}

export function paintGrip(ctx,grip,label){
  ctx.save()
  const [x,y]=grip.center
  ctx.beginPath();ctx.moveTo(...grip.from);ctx.lineTo(x,y)
  ctx.strokeStyle='#163e40';ctx.lineWidth=4;ctx.stroke()
  ctx.strokeStyle='#ffbd42';ctx.lineWidth=2;ctx.stroke()
  ctx.beginPath();ctx.arc(x,y,10,0,2*Math.PI)
  ctx.fillStyle='#ffbd42';ctx.fill();ctx.strokeStyle='white';ctx.stroke()
  ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillStyle='#143939'
  ctx.font='bold 15px "Segoe UI Symbol",sans-serif';ctx.fillText('↻',x,y)
  if(label)paintReadout(ctx,grip.center,label)
  ctx.restore()
}

export function paintReadout(ctx,[x,y],label,warning=false,centered=false){
  ctx.save()
  ctx.font='bold 12px "Segoe UI",sans-serif'
  ctx.textAlign='center';ctx.textBaseline='middle'
  const width=ctx.canvas.clientWidth||ctx.canvas.width,height=ctx.canvas.clientHeight||ctx.canvas.height
  const w=Math.min(ctx.measureText(label).width+18,width-8)
  const left=Math.max(4,Math.min(width-w-4,centered?x-w/2:x+18+w<=width-4?x+18:x-18-w))
  const top=Math.max(4,Math.min(height-28,y-12))
  ctx.fillStyle=warning?'#9a3023':'#143939'
  ctx.beginPath();ctx.roundRect(left,top,w,24,6);ctx.fill()
  ctx.strokeStyle='#ffffffcc';ctx.lineWidth=1;ctx.stroke()
  ctx.fillStyle='#fff';ctx.fillText(label,left+w/2,top+12,w-10)
  ctx.restore()
}

export function pinHover(s,map){
  const card=$('#buildingTip')
  let timer,candidate,stamp
  const clear=()=>{
    clearTimeout(timer)
    candidate=null
    if(s.hoverPin){s.hoverPin=null;map.redraw()}
    card.hidden=true;card.replaceChildren()
  }
  function move(p){
    const item=map.hitPin(p)
    if(!item||item.pin.id===s.selection)return clear()
    if(candidate===item.pin)return
    clear()
    const f=candidate=item.pin
    const anchor=item.r?item:{...item,x:p[0],y:p[1]}
    timer=setTimeout(()=>{
      if(candidate!==f||map.hitPin(p)?.pin!==f)return clear()
      s.hoverPin=f.id;map.redraw()
      card.innerHTML=(s.city.demo?'':picture)+'<section><strong>'+esc(f.name)+'</strong><b>'+lot(f.assetRef)+'</b>'+
        (f.note?'<small>'+esc(f.note.slice(0,95))+'</small>':'')+
        (f.reason?'<p>'+esc(f.reason.slice(0,220))+'</p>':'')+'</section>'
      card.hidden=false
      const {clientWidth:w,clientHeight:h}=card.parentElement
      const cw=card.offsetWidth,ch=card.offsetHeight
      // Keep other study markers discoverable, especially on the walk from one site to the next.
      const candidates=[[anchor.x+22,anchor.y-ch/2],[anchor.x-22-cw,anchor.y-ch/2],
        [anchor.x-22-cw,anchor.y-ch+34],[anchor.x+22,anchor.y-ch+34],
        [anchor.x+22,anchor.y-34],[anchor.x-22-cw,anchor.y-34],
        [anchor.x-cw/2,anchor.y+22],[anchor.x-cw/2,anchor.y-22-ch]].map(([left,top])=>{
        const x=Math.max(6,Math.min(left,w-cw-6)),y=Math.max(6,Math.min(top,h-ch-6))
        const coversSelf=x<anchor.x+16&&x+cw>anchor.x-16&&y<anchor.y+16&&y+ch>anchor.y-16
        return {x,y,score:map.pinsInRect(x,y,cw,ch)+(coversSelf?10000:0)}
      })
      const {x,y}=candidates.sort((a,b)=>a.score-b.score)[0]
      card.style.left=x+'px';card.style.top=y+'px'
      if(!s.city.demo)renderArt(card.querySelector('figure'),f.assetRef,cache)
    },180)
  }
  function reset(){
    clear();cache.clear()
  }
  function invalidate(){
    reset()
    s.resetModels?.()
    s.blockPick?.refreshArt()
    s.refreshMemberArt?.()
    if(s.city&&s.plan)showArtwork(s)
  }
  window.addEventListener('blur',clear)
  window.addEventListener('pagehide',reset)
  window.addEventListener('pageshow',e=>{if(e.persisted)invalidate()})
  return {clear,move,reset,invalidate,inventory(next){
    if(stamp!==undefined&&next!==stamp)invalidate()
    stamp=next
  }}
}
