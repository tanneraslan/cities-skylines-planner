import {api,copyText,readLocalText,saveLocalText} from './host.mjs'
import {networkHalfWidth} from '/zoning.mjs'
import {esc,icon} from './controls.mjs'
import {pointer} from './canvas.mjs'
import {observeArt,renderArt} from './art.mjs'
import {contains} from '/records.mjs'
import {draftHandlers} from './lot-drawing.mjs'
import {snapFrontage} from './zone-grid.mjs'
import {rowShuffle,lotLayout,readLayouts} from '/row-state.mjs'
import {footprint,conflictingPin,nearestLotGap} from '/asset-pin.mjs'
import {rotationGrip,pinDrag,pinBearing} from './pin-picking.mjs'
import {paintGrip,paintReadout} from './pins.mjs'
import {mountBuildingFilters,mountTagEditor,facetLabel} from './building-filters.mjs'
import {inside,extents} from '/spatial.mjs'
import {mountFit,fittedRoof} from '/lot-fit-ui.mjs'
import {quadPoint,placementCheck} from '/lot-fit.mjs'
import {modelKey} from '/building-model.mjs'

const length=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1])
const mid=(a,b)=>[(a[0]+b[0])/2,(a[1]+b[1])/2]
const format=n=>Number(n.toFixed(1))+' m'
const types={residential:'Residential',mixed:'Mixed use',commercial:'Commercial',office:'Office',industrial:'Industrial'}
const fill={residential:'#73bf9c',mixed:'#ad9bdb',commercial:'#6cacde',office:'#db8cab',industrial:'#e5be62',unknown:'#91a7af'}
const useOf=lot=>lot.facets?.rowUse||'unknown'
const streetLetter=i=>(i>=26?streetLetter(Math.floor(i/26)-1):'')+String.fromCharCode(65+i%26)
function direction({start:[x,y],end:[u,v]}){
  return ['N','NE','E','SE','S','SW','W','NW'][(Math.round(Math.atan2(v-y,u-x)*4/Math.PI)+8)%8]
}
// Pick the curb in screen space. Adjacent sides of the same street have
// different outward arrows, even on a foreshortened block in 3D.
function streetAt(options,p,screen){
  let hit=-1,nearest=16
  for(const [i,f] of options.entries()){
    const [x,y]=screen(f.start),[u,v]=screen(f.end)
    const dx=u-x,dy=v-y
    const t=Math.max(0,Math.min(1,((p[0]-x)*dx+(p[1]-y)*dy)/(dx*dx+dy*dy||1)))
    const d=Math.hypot(p[0]-x-t*dx,p[1]-y-t*dy)
    if(d<nearest){hit=i;nearest=d}
  }
  return hit
}
// The same unnamed road may border several blocks. Match the displayed
// street letters by distance along the oriented edge, including split rows.
function orientationLabel(f,zones){
  const {name,start,end}=f
  const d=length(start,end),dx=(end[0]-start[0])/d,dy=(end[1]-start[1])/d
  const letters=[]
  for(const [i,z] of zones.entries()){
    const [a,b]=[z.start,z.end].map(([x,y])=>[(x-start[0])*dx+(y-start[1])*dy,(y-start[1])*dx-(x-start[0])*dy])
    if(a[0]<b[0]&&a[0]<d-.1&&b[0]>.1&&Math.max(Math.abs(a[1]),Math.abs(b[1]))<.1)letters.push(streetLetter(i))
  }
  return direction(f)+' · '+(letters.length?letters.join('/')+' · ':'')+name+' · '+Math.round(d)+' m'+
    (f.source==='road'?' · estimated':f.source==='boundary'?' · boundary':'')
}
const btn=(op,label)=>'<button type="button" class="outline" data-block="'+op+'">'+label+'</button>'
const cardTool=(op,image,label)=>'<button type="button" data-block="'+op+'" aria-label="'+label+'" title="'+label+'">'+icon(image)+'</button>'
function strip(o){
  const [x,y]=o.start,[u,v]=o.end,k=(o.side==='right'?1:-1)/(length(o.start,o.end)||1)
  const shift=(p,depth)=>[p[0]+(y-v)*k*depth,p[1]+(u-x)*k*depth]
  const far=o.setback+8*o.depth
  return [shift(o.start,o.setback),shift(o.end,o.setback),shift(o.end,far),shift(o.start,far)]
}
export function openBlock(s,feature,{send,map,choose,toast,refresh,unsquare,updateHistory}){
  if(s.ink.length||s.buffer||s.naming||s.vertical||s.tool!=='pan')return toast('Finish editing or switch to Select first.')
  let area=feature?.kind==='area'?feature:null
  const edge=feature?.kind==='roads'?feature:null
  const panel=document.createElement('section')
  panel.className='frontage float'
  panel.setAttribute('aria-label','Plan lots')
  panel.innerHTML='<div class="row block-head"><h2>Plan lots</h2><div class="spacer"></div>'+
    '<button type="button" data-block="gallery"><span>'+icon('layout-grid')+'Gallery</span><span>'+icon('sliders-horizontal')+'Setup</span></button>'+
    btn('pause','Pause')+'<button aria-label="Discard lot preview" title="Discard lot preview" data-block="close">'+icon('x')+'</button></div>'+
    '<div data-selection hidden><div class="selection-info"></div><div class="row lot-actions" role="group" aria-label="Selected buildings">'+btn('reroll','Shuffle selected')+btn('pinSelection','Pin')+btn('deselect','Clear')+'</div></div>'+
    '<div class="lot-tools">'+btn('polygon',icon('vector-polygon')+'Polygon')+btn('lasso',icon('pencil')+'Freehand')+btn('draw',icon('route')+'Street line')+'</div>'+
    '<div class="cell-options"><label><input type="checkbox" data-cells checked> 8 m grid</label><label><input type="checkbox" data-snap checked> Snap</label><small data-grid-source></small></div>'+
    '<div data-draft><p></p><div class="row">'+btn('undo','Undo corner')+btn('finish','Find streets')+'</div></div>'+
    '<div data-sites hidden><div class="row"><strong data-count></strong><div class="spacer"></div>'+btn('frame','See all')+'</div>'+
    '<div class="zone-select">'+btn('prev','‹')+'<select aria-label="Frontage zone"></select>'+btn('next','›')+'</div>'+
    '<div class="lot-orient"><button type="button" data-block="face" aria-pressed="false" title="Choose a street on the map to face first">'+icon('map-pin')+'Face street</button>'+
    '<select data-orient aria-label="Street to face first"></select></div>'+
    '<div class="face-help" role="status" hidden>Pick a curb to turn the rows. Dashed edges override the grid. Esc cancels.</div>'+
    '<details data-notes><summary>Street checks</summary><small data-source></small>'+
    '<label>Find frontage from<select data-frontage-mode><option value="auto">Game grid + Face street</option><option value="saved">Saved cells only</option><option value="estimated">Estimate without the grid</option></select></label>'+
    '<small></small></details></div>'+
    '<div class="lot-layout" hidden>'+
    '<select data-layout-pick aria-label="Saved lot layouts" title="Reuse depth, setback, gap and plot limit"></select>'+
    '<input data-layout-name aria-label="Layout name" maxlength="48" placeholder="Layout name" hidden>'+
    '<button type="button" data-layout-save title="Save depth, setback, gap and plot limit in this browser">Save layout</button>'+
    '<button type="button" data-layout-delete title="Delete selected layout" aria-label="Delete selected layout" hidden>'+icon('trash-2')+'</button>'+
    '<button type="button" data-layout-cancel aria-label="Cancel naming" hidden>'+icon('x')+'</button></div>'+
    '<form><div class="block-set"><small data-location></small>'+
    '<div class="row" data-manual><strong data-distance></strong>'+btn('flip','Flip side')+'</div>'+
    '<div class="row"><label title="Lot depth in 8 m cells">Cells deep<input type="number" required name="depth" min="1" max="128" value="4"></label>'+
    '<label title="Distance back from the selected street edge">Setback · m<input type="number" required name="setback" min="0" max="1000" step=".5" value="'+(edge?Math.ceil(networkHalfWidth(edge)*2)/2:0)+'"></label>'+
    '<label title="Minimum open space between lot edges. Use zero for attached lots.">Gap · m<input type="number" required name="spacingM" min="0" max="100" step=".5" value="0"></label></div>'+
    '<label>Asset search<input name="query" type="search" maxlength="100" placeholder="Name, collection or tag"></label>'+
    '<details class="lot-mix"><summary>Building mix</summary>'+
    '<label>Max plots<input type="number" required name="maxCount" min="1" max="12" value="12"></label>'+
    '<small>Leave blank for a consistent style. Use 3 and 1 for roughly three to one.</small>'+
    Object.entries(types).map(([id,name])=>'<label class="lot-weight">'+name+'<span data-pct="'+id+'"></span><input type="number" data-type="'+id+'" min="0" max="100" placeholder="0"></label>').join('')+
    '<button type="button" data-block="resetMix">Reset mix</button></details>'+
    '<details class="lot-style"><summary>Building preferences</summary>'+
    '<div class="row">'+
    '<label>Max floors<input type="number" min="1" max="180" name="maxFloors" placeholder="Any"></label></div>'+
    '<small>A floor limit excludes unknown heights.</small>'+
    '<label>Prefer<input name="character" maxlength="120" placeholder="Brick, storefronts, early industrial"></label>'+
    '</details></div>'+
    '<div class="row lot-search"><button class="primary" type="submit">Find buildings</button>'+btn('all','Fill all zones')+'</div>'+
    (unsquare?'<label class="lot-auto"><input type="checkbox" name="autoFit" checked> Fit with Unsquare</label>':'')+'</form>'+
    '<output aria-live="polite"></output><div class="lot-key"></div><div data-row></div>'
  document.querySelector('#viewport').append(panel)
  const el=q=>panel.querySelector(q),button=k=>el('[data-block="'+k+'"]')
  const form=el('form'),fields=form.elements
  const result=el('[data-row]'),status=el('output'),search=el('[type=submit]'),zonePick=el('.zone-select select')
  const jump=button('gallery')
  function updateJump(){
    const inGallery=panel.scrollTop>0&&result.firstChild&&result.getBoundingClientRect().top-panel.getBoundingClientRect().top<panel.clientHeight*.55
    jump.classList.toggle('at-gallery',!!inGallery)
  }
  function showGallery(){
    if(!result.querySelector('.lot-gallery'))return
    panel.scrollTop+=result.getBoundingClientRect().top-el('.block-head').getBoundingClientRect().bottom
    updateJump()
  }
  panel.addEventListener('scroll',updateJump,{passive:true})
  // Selection tools can change size or float onto the map on the next paint.
  // Anchor the gallery during either transition, even with scroll anchoring off.
  function galleryTop(){
    return jump.classList.contains('at-gallery')?result.getBoundingClientRect().top:null
  }
  function restoreGallery(top){
    if(top===null)return
    const shift=result.getBoundingClientRect().top-top
    if(shift)panel.scrollTop+=shift
  }
  const snapshot=s.city.id
  let stopArt
  let revision=s.plan.revision,generation=0,building=false,custom=false,manual=null,requesting=false,filling=false
  const model=s.blockPick={pick,close,cells:true,snap:true,start:null,end:null,side:'right',hover:-1,zones:[],active:-1,draft:[],site:null}
  model.refreshArt=()=>{
    stopArt?.()
    if(model.report&&!panel.hidden)
      stopArt=observeArt(result,model.report.lots.map(l=>l.item.assetRef),'article[data-lot] figure')
  }
  Object.assign(model,draftHandlers(model,map,{finish:detect,inside:p=>inside(s.city,p),
    notify:text=>status.textContent=text,ready:n=>{
      updateHistory()
      button('finish').disabled=n<3;button('undo').disabled=n===0
      if(model.drawing==='polygon')el('[data-draft] p').textContent=n===0?'Click around a block, including its street edges.':
        n+' corners · '+(n<3?'Keep tracing the site.':'Click the first point or press Enter to finish.')
    }}))
  const filters=mountBuildingFilters(form,{initial:area?.buildingStyle?.filters,onChange:dirty})
  const zone=()=>model.zones[model.active]??manual
  const orient=el('[data-orient]')
  const canvas=document.querySelector('#map')
  function focusStreet(i){
    if(i!==model.streetHover){model.streetHover=i;map.redraw()}
  }
  function hoverStreet(e){
    focusStreet(e.buttons?-1:streetAt(model.orientations,pointer(canvas,e),map.screen))
  }
  const leaveStreet=()=>focusStreet(-1)
  model.faceStreet=on=>{
    if(!on&&!model.facing)return
    model.facing=on
    model.streetHover=-1
    button('face').setAttribute('aria-pressed',String(on))
    el('.face-help').hidden=!on
    const listen=on?'addEventListener':'removeEventListener'
    canvas[listen]('pointermove',hoverStreet)
    canvas[listen]('pointerleave',leaveStreet)
    map.redraw()
  }
  const frontageMode=el('[data-frontage-mode]')
  const grid=el('[data-cells]'),snap=el('[data-snap]')
  const source=el('[data-grid-source]')
  const sourceLabel=()=>s.city.zoning?.grid?'Game grid':s.city.zoning?.blocks?.length?'Painted + estimated':'Estimated grid'
  if(!s.city.zoning?.grid)frontageMode.options[0].textContent='Automatic'
  source.textContent=sourceLabel()
  source.title='Solid green lines follow saved cells. Dashed lines are estimates. Hold Alt to skip snapping.'
  let priorCells=s.layers.zoneGrid
  model.savedGrid=()=>priorCells
  model.cellToggle=value=>{
    s.layers.zoneGrid=grid.checked=model.cells=value
    snap.disabled=!value;snap.checked=value&&model.snap;s.gridHit=null
    refresh()
  }
  grid.onchange=()=>model.cellToggle(grid.checked)
  model.cellToggle(true)
  snap.onchange=()=>{model.snap=snap.checked;s.gridHit=null;map.redraw()}
  const rows=()=>model.zones.length?model.zones:manual?[manual]:[]
  const selectedLots=()=>rows().flatMap(z=>z.row?.lots.filter(l=>l.selected)??[])
  // Move the existing controls as one group. Keep their focus, shortcuts and
  // selection logic, falling back to the panel when the map has no safe room.
  const actions=el('.lot-actions')
  const obstacles=[panel,...document.querySelectorAll('#toolbar,#modelTools,#modelFocus,#view3d,#scale,#coordinates')]
  function placeActions(canvas,c){
    const lot=c?.lot??model.report?.lots.findLast(l=>l.selected)
    if(!lot||zone()?.dirty||changed()||model.drawing||result.querySelector('.lotFit[open]'))return
    const view=s.orbiting?s.projection.view():null
    const entry=view&&s.projection.entry(lot)
    if(view&&!entry)return
    const shape=entry?.outline??model.fit?.lots[model.report.lots.indexOf(lot)]?.outline??lot.outline
    const points=shape.map(q=>map.screen(q))
    if(view)points.push(...shape.map(q=>view.screen(q,entry.top)))
    if(c?.grip)points.push(c.grip.center)
    const [left,top,right,bottom]=extents(points)
    const rect=canvas.getBoundingClientRect(),x=rect.left+(left+right)/2,y=rect.top+(top+bottom)/2
    if(x<rect.left||x>rect.right||y<rect.top||y>rect.bottom)return
    const blocked=obstacles.map(node=>node.getBoundingClientRect()).filter(r=>r.width&&r.height)
    const end=blocked[0]?.width<rect.width*.8?blocked[0].left:rect.right
    // Leave adjacent lots reachable for Shift-click, including vertical rows.
    for(const peer of model.report.lots){
      if(peer===lot)continue
      const [u,v]=map.screen(peer.center)
      const [a,b]=view?view.screen(peer.center,s.projection.entry(peer)?.top):[u,v]
      blocked.push({left:rect.left+Math.min(a,u)-6,right:rect.left+Math.max(a,u)+6,
        top:rect.top+Math.min(b,v)-6,bottom:rect.top+Math.max(b,v)+6})
    }
    const w=224,h=44,pad=17,mid=Math.max(rect.left+6,Math.min(x-w/2,end-w-6))
    const options=[[mid,rect.top+bottom+pad],[mid,rect.top+top-pad-h],
      [rect.left+left-pad-w,y-h/2],[rect.left+right+pad,y-h/2]]
    return options.find(([u,v])=>u>=rect.left+6&&u+w<=rect.right-6&&v>=rect.top+6&&v+h<=rect.bottom-6&&
      !blocked.some(r=>u+w>r.left-5&&u<r.right+5&&v+h>r.top-5&&v<r.bottom+5))
  }
  function control(){
    const row=model.report
    if(!row||model.facing||requesting||building||zone()?.dirty||model.drawing||changed()||model.fit?.adjustedCount||
      model.fit?.blockedCount||result.querySelector('.lotFit[open]'))return
    const selected=selectedLots()
    if(selected.length!==1)return
    const [lot]=selected,index=row.lots.indexOf(lot)
    if(index<0)return
    const view=s.orbiting?s.projection.view():null
    const top=view?s.projection.entry(lot)?.top:0
    if(top==null)return
    const project=q=>view?view.screen(q,top):map.screen(q)
    const [x,y]=project(lot.center)
    const item={pin:lot.item,x,y,markerY:y,top,outline:lot.outline,corners:lot.outline.map(project)}
    return {item,view,lot,index,project,grip:rotationGrip(item,view)}
  }
  model.paintControl=ctx=>{
    const c=control()
    if(model.dragHint||model.facing)actions.style.visibility='hidden'
    else{
      actions.style.visibility=''
      const at=placeActions(ctx.canvas,c)
      if(actions.classList.contains('on-map')!==!!at){
        const top=galleryTop()
        actions.classList.toggle('on-map',!!at)
        restoreGallery(top)
      }
      if(at){
        actions.style.left=Math.round(at[0])+'px'
        actions.style.top=Math.round(at[1])+'px'
      }
    }
    if(!c)return
    const hint=model.dragHint
    if(!hint?.problem&&hint?.gap?.gapM>.05){
      const a=map.screen(hint.gap.from),b=map.screen(hint.gap.to)
      ctx.save()
      ctx.beginPath();ctx.moveTo(...a);ctx.lineTo(...b)
      ctx.lineWidth=4;ctx.strokeStyle='#ffffffe0';ctx.stroke()
      ctx.lineWidth=2;ctx.strokeStyle='#103f40';ctx.setLineDash([4,3]);ctx.stroke()
      ctx.fillStyle='#103f40'
      for(const q of [a,b]){ctx.beginPath();ctx.arc(...q,3,0,Math.PI*2);ctx.fill()}
      ctx.restore()
    }
    if(hint?.problem){
      // Draw the actual roof-plane rectangle in 3D. The ground shadow can
      // be many pixels away from the building under the pointer.
      ctx.save()
      ctx.beginPath()
      c.item.corners.forEach((p,i)=>ctx[i?'lineTo':'moveTo'](...p))
      ctx.closePath()
      ctx.fillStyle='#bc271d42';ctx.fill()
      ctx.lineWidth=3;ctx.strokeStyle='#c03621';ctx.stroke()
      if(hint.violation){
        const from=c.project(hint.violation.from),to=c.project(hint.violation.to)
        ctx.beginPath();ctx.moveTo(...from);ctx.lineTo(...to)
        ctx.lineWidth=5;ctx.strokeStyle='white';ctx.stroke()
        ctx.lineWidth=2.5;ctx.strokeStyle='#c03621';ctx.stroke()
        ctx.beginPath();ctx.arc(...from,5,0,2*Math.PI)
        ctx.fillStyle='#c03621';ctx.fill();ctx.strokeStyle='white';ctx.lineWidth=2;ctx.stroke()
      }
      ctx.restore()
    }
    if(c.grip)paintGrip(ctx,c.grip)
    if(hint)paintReadout(ctx,hint.pixel,hint.label,!!hint.problem)
  }
  model.lotControl=p=>{
    const c=control()
    if(!c)return
    const rotate=c.grip&&length(c.grip.center,p)<=13
    if(rotate||(c.view?s.projection.pick(p)?.lot===c.lot:contains(c.item.corners,p)))return {...c,rotate}
  }
  model.dragLot=(c,p,add)=>{
    const row=model.report,id=generation,fit=model.fit
    const {index,lot}=c,drag=pinDrag(c,p,map.world)
    const others=row.lots.filter(l=>l!==lot).map(l=>l.item)
    const neighbors=rows().filter(z=>z.row!==row&&!z.dirty).flatMap(z=>z.row?.lots.map(l=>l.item)??[])
    let pose
    return {
      move(pixel,shift,alt){
        if(!current(id)||(!pose&&length(p,pixel)<4))return
        const delta=drag(pixel,shift)
        if(!delta)return
        const item={...lot.item,points:delta.points,assetRef:delta.assetRef}
        const snapMove=!c.rotate&&!alt&&model.cells&&model.snap&&snapFrontage(zone(),footprint(item),c.project,shift)
        if(snapMove)item.points=[item.points[0].map((x,i)=>x+snapMove[i])]
        pose={center:item.points[0],bearing:pinBearing(item.assetRef)}
        const outline=footprint(item)
        const {gapM,violation}=row.placement?placementCheck(row.placement,outline):{}
        const gap=!violation&&nearestLotGap(item,others)
        let problem
        if(violation){
          const edge={setback:'setback',boundary:'zone edge',reserved:'reserved space'}[violation.kind]
          const by=violation.overM<.05?'<0.1 m':format(violation.overM)
          problem=violation.kind==='reserved'?'Crosses reserved space':by+' past '+edge
        }else{
          if(gap?.overlap)problem='Overlaps lot '+gap.other.assetRef.siteNumber
          else if(conflictingPin(item,neighbors))problem='Overlaps another street’s building'
        }
        const details=[]
        if(snapMove)details.push('Game grid')
        else if(c.rotate||!gap||problem)details.push(delta.label)
        if(problem)details.push(problem)
        else{
          if(gapM!=null)details.push(format(Math.max(0,row.setback+gapM))+' from street edge')
          if(gap)details.push((gap.gapM<1e-6?'Touches':gap.gapM<.05?'<0.1 m to':format(gap.gapM)+' to')+' lot '+gap.other.assetRef.siteNumber)
        }
        model.dragHint={pixel,problem,violation,gap,label:details.join(' · ')}
        model.fit=null
        row.lots[index]={...lot,item,center:pose.center,outline}
        map.redraw()
      },
      end(cancelled){
        const problem=model.dragHint?.problem
        if(pose)row.lots[index]=lot
        model.dragHint=null
        if(model.report===row)model.fit=fit
        map.redraw()
        if(cancelled||!current(id))return
        if(pose){
          if(problem)return toast(problem+' · Position restored')
          find(false,false,false,{index,pose})
        }
        else if(!c.rotate)mark(lot,add)
      }
    }
  }
  const locked=()=>rows().some(z=>z.row?.lots.some(l=>l.pinned||l.lockedFields?.length))
  const layoutBar=el('.lot-layout'),layoutPick=el('[data-layout-pick]'),layoutName=el('[data-layout-name]')
  const saveLayout=el('[data-layout-save]'),removeLayout=el('[data-layout-delete]'),cancelName=el('[data-layout-cancel]')
  const layoutKey='planner.lot-layouts.v1',dimensions=['depth','setback','spacingM','maxCount']
  const read=()=>{try{return readLayouts(readLocalText(layoutKey))}catch{return []}}
  let layouts=read(),activeLayout=''
  function showLayouts(){
    layoutBar.hidden=form.hidden&&!layouts.length
    if(!layoutName.hidden)return
    layoutPick.replaceChildren(new Option('Custom layout',''),...layouts.map(l=>{
      const option=new Option(l.name,l.name)
      option.title=l.depth+' cells deep · '+l.setback+' m setback · '+l.spacingM+' m gap · '+l.maxCount+' plots'
      return option
    }))
    layoutPick.options[0].disabled=true
    layoutPick.value=activeLayout
    layoutPick.disabled=!layouts.length
    saveLayout.hidden=form.hidden
    removeLayout.hidden=!activeLayout
  }
  function naming(on){
    layoutName.hidden=cancelName.hidden=!on
    layoutPick.hidden=on
    if(!on){showLayouts();return}
    removeLayout.hidden=true
    layoutName.value=activeLayout
    layoutName.focus();layoutName.select()
  }
  function persist(next,name){
    try{saveLocalText(layoutKey,JSON.stringify(next))}
    catch{return toast('Browser storage unavailable. No layout changes saved.')}
    layouts=next;activeLayout=name;naming(false)
    toast(name?'Layout saved in this browser.':'Layout removed. Current settings kept.')
  }
  saveLayout.onclick=()=>{
    for(const key of dimensions)if(!fields[key].reportValidity())return
    if(layoutName.hidden)return naming(true)
    const layout=lotLayout({name:layoutName.value,...Object.fromEntries(dimensions.map(k=>[k,fields[k].valueAsNumber]))})
    if(!layout){layoutName.focus();return toast('Enter a layout name.')}
    const saved=read(),others=saved.filter(l=>l.name.toLowerCase()!==layout.name.toLowerCase())
    if(others.length<saved.length&&!confirm('Replace the saved layout “'+layout.name+'”?'))return
    persist([layout,...others],layout.name)
  }
  cancelName.onclick=()=>naming(false)
  layoutName.onkeydown=e=>{
    e.stopPropagation()
    if(e.key==='Enter'&&!e.isComposing){e.preventDefault();saveLayout.click()}
    if(e.key==='Escape'){e.preventDefault();naming(false)}
  }
  removeLayout.onclick=()=>{
    if(activeLayout&&confirm('Remove “'+activeLayout+'” from this browser?'))
      persist(read().filter(l=>l.name!==activeLayout),'')
  }
  layoutPick.onchange=()=>{
    const layout=layouts.find(l=>l.name===layoutPick.value)
    if(!layout||building){layoutPick.value=activeLayout;return}
    const redetect=model.site&&layout.depth!==model.requestedDepth
    if(redetect&&locked()){
      layoutPick.value=activeLayout
      return toast('Release building and property pins before changing zone depth.')
    }
    const changed=dimensions.some(k=>fields[k].valueAsNumber!==layout[k])
    for(const k of dimensions)fields[k].value=layout[k]
    activeLayout=layout.name;showLayouts()
    if(!changed&&!redetect)return
    if(redetect)return detect(model.site)
    if(zone()){dirty(true);find()}
  }
  function selection(){
    const top=galleryTop()
    const lots=selectedLots()
    el('[data-selection]').hidden=!lots.length
    const info=el('.selection-info')
    if(lots.length){
      const one=lots.length===1,l=lots[0],f=l.facets??{}
      const body=one?'<div class="lot-feature"><figure><img hidden><figcaption></figcaption></figure><div>'+
        '<b>'+esc(l.item.assetRef.packageName||f.displayName||l.name)+'</b><small>'+esc(f.displayName||l.name)+'</small>'+
        '<small data-height></small>'+(l.pose&&model.report?.lots.includes(l)?btn('resetSelected','Reset position'):'')+'</div></div>':
        '<b>'+lots.length+' buildings selected</b><small>'+lots.filter(l=>l.pinned).length+' pinned</small>'
      const shared=Object.entries(lockLabels(l)).filter(([key,label])=>label&&lots.every(v=>lockLabels(v)[key]))
      info.innerHTML=body+'<div class="quick-locks"><span>Keep</span>'+shared.map(([key,label])=>{
        const count=lots.filter(v=>v.lockedFields?.includes(key)).length
        return '<button type="button" data-keep="'+key+'" aria-pressed="'+(count===lots.length?'true':count?'mixed':'false')+'">'+label+'</button>'
      }).join('')+'</div>'
      const height=info.querySelector('[data-height]')
      if(height){
        height.dataset.height=modelKey(l.item.assetRef)
        renderArt(info.querySelector('figure'),l.item.assetRef)
      }
    }else info.replaceChildren()
    button('reroll').textContent='Shuffle selected · '+lots.length
    button('reroll').disabled=lots.every(l=>l.pinned)
    button('pinSelection').textContent=lots.every(l=>l.pinned)?'Unpin':'Pin'
    for(const card of panel.querySelectorAll('[data-lot]')){
      const lot=model.report?.lots[+card.dataset.lot]
      if(!lot)continue
      card.classList.toggle('picked',!!lot.selected)
      card.querySelector('[data-block=pick]').setAttribute('aria-pressed',!!lot.selected)
      const b=card.querySelector('[data-block=pin]')
      b.setAttribute('aria-pressed',!!lot.pinned)
      b.title=lot.pinned?'Unpin building':'Pin building'
      b.setAttribute('aria-label',b.title)
      const swap=card.querySelector('[data-block=swap]')
      if(swap){
        swap.disabled=!lot.alternatives?.length||!!(lot.pinned||lot.lockedFields?.length)
        swap.title=lot.pinned?'Unpin to swap':lot.lockedFields?.length?'Release property locks to swap':
          lot.alternatives?.length?'Swap building':'No alternate building fits'
      }
      for(const cb of card.querySelectorAll('[data-lock]'))cb.checked=lot.lockedFields?.includes(cb.dataset.lock)??false
      const n=lot.lockedFields?.length
      const locks=card.querySelector('.lot-locks summary')
      locks.title='Keep properties'+(n?' · '+n:'')
      locks.setAttribute('aria-label',locks.title)
      locks.classList.toggle('has-locks',!!n)
    }
    restoreGallery(top)
    map.redraw()
  }
  function mark(lot,add){
    const single=lot.selected&&selectedLots().length===1
    if(!add)for(const other of selectedLots())other.selected=false
    lot.selected=add?!lot.selected:!single
    selection()
  }
  const changed=()=>s.plan.revision!==revision||s.city.id!==snapshot
  const current=id=>generation===id&&panel.isConnected&&!changed()
  // Store only inverse transforms. Rebuild the proposal through the solver
  // so the current locks, selections and placement checks always apply.
  const past=[],future=[]
  let historyRow=null
  function historyControls(){
    model.positionHistory={undo:!requesting&&past.length,redo:!requesting&&future.length}
    updateHistory()
  }
  function clearHistory(){
    historyRow=null
    past.length=future.length=0
    historyControls()
  }
  function setPin(lot,pinned){
    lot.pinned=pinned
    // An explicit pin choice supersedes automatic pinning by previous moves.
    const index=historyRow?.lots.indexOf(lot)
    if(index>=0)for(const entry of [...past,...future])if(entry.index===index)entry.pinned=pinned
  }
  model.history=(redo=false)=>{
    if(model.drawing){
      if(!redo&&!requesting)model.undo()
      return
    }
    if(!model.report)return
    const stack=redo?future:past
    if(!stack.length||historyRow!==model.report||historyRow!==zone()?.row||requesting||building||
      model.dragHint||zone().dirty||panel.hidden)return
    if(result.querySelector('.lotFit[open]'))toast('Close the shape study to change positions.')
    else find(false,false,false,{...stack.at(-1),replay:stack})
  }
  document.body.classList.add('blocking')
  if(innerWidth<=720)document.body.classList.add('fold')
  function close(){
    model.faceStreet(false)
    generation++;stopArt?.();panel.remove()
    if(s.blockPick===model)s.blockPick=null
    if(s.parkedLots===model)s.parkedLots=null
    document.body.classList.remove('blocking')
    if(!panel.hidden)s.layers.zoneGrid=priorCells
    s.gridHit=null
    refresh()
  }
  model.pause=()=>{
    el('.buildingFilters').open=false
    model.faceStreet(false)
    if(model.drawing==='lasso')model.brushCancel()
    if(!model.site&&!model.start&&!model.draft.length)return close()
    model.cursor=null
    cancel()
    s.parkedLots=model;s.blockPick=null;panel.hidden=true
    stopArt?.()
    document.body.classList.remove('blocking')
    s.layers.zoneGrid=priorCells
    s.gridHit=null
    refresh()
    toast('Lots paused in this tab. Use Resume lots to continue.')
  }
  model.resume=()=>{
    if(s.buffer||s.ink.length||s.vertical||s.naming)return toast('Finish the current edit before resuming lots.')
    if(s.city.id!==snapshot){close();return toast('The snapshot changed. Draw a new area.')}
    choose(null)
    priorCells=s.layers.zoneGrid
    s.parkedLots=null;s.blockPick=model;panel.hidden=false
    model.refreshArt()
    model.cellToggle(model.cells)
    document.body.classList.add('blocking')
    if(changed()){
      revision=s.plan.revision
      dirty()
      status.textContent='The map changed. Refresh the matches before sending any for review.'
    }
    zoneList();selection();map.redraw()
    if(model.site&&!model.zones.length&&el('[data-sites]').hidden)detect(model.site)
  }
  function cancel(){
    generation++;requesting=filling=false
    historyControls()
    search.disabled=false;fillControls()
  }
  function clear(){
    model.faceStreet(false)
    clearHistory()
    stopArt?.()
    actions.classList.remove('on-map')
    actions.style.visibility=''
    result.replaceChildren();status.textContent=''
    el('.lot-key').replaceChildren()
    Object.assign(model,{hover:-1,report:null,fit:null,fitBoundary:null,fitSettings:null,options:null})
    map.redraw()
  }
  function draw(tool){
    if(locked()&&!confirm('Start a new outline and discard the current pinned choices?'))return
    cancel();clear()
    area=null;manual=null;model.preferred=model.orientationIndex=undefined
    model.frontageMode=frontageMode.value='auto'
    el('[data-notes]').open=false
    source.textContent=sourceLabel()
    el('[data-selection]').hidden=true
    Object.assign(model,{drawing:tool==='draw'?null:tool,draft:[],cursor:null,zones:[],active:-1,start:null,end:null,site:null})
    updateHistory()
    el('[data-sites]').hidden=form.hidden=true
    el('[data-draft]').hidden=false
    el('[data-draft] .row').hidden=tool!=='polygon'
    el('[data-draft] p').textContent=tool==='lasso'?'Drag around the whole site. Release to find street edges.':
      tool==='draw'?'Click both ends of the frontage along the property line.':'Click around a block, including its street edges.'
    button('finish').disabled=button('undo').disabled=true
    for(const b of panel.querySelectorAll('.lot-tools button'))b.setAttribute('aria-pressed',String(b.dataset.block===tool))
    if(!activeLayout)fields.setback.value='0'
    naming(false)
    panel.scrollTop=0
  }
  function pick(p,pin=false,add=false,hit){
    if(model.facing){
      const i=streetAt(model.orientations,map.screen(p),map.screen)
      if(i<0)return toast('Click a highlighted street edge or arrow.')
      return face(i)
    }
    if(model.drawing){if(model.drawing==='polygon')model.addPoint(p);return}
    if(model.zones.length||manual){
      const index=manual?-1:hit?.zi??model.zones.findIndex(v=>contains(v.polygon,p))
      if(index<0&&!manual){
        if(!add&&!pin){for(const l of selectedLots())l.selected=false;selection()}
        return
      }
      if(index!==model.active)select(index)
      if(!model.report)return
      const body=model.report.lots.findIndex(l=>contains(l.outline,p))
      const i=hit?.i??(body>=0?body:model.report.lots.findIndex(l=>contains(l.plot||l.outline,p)))
      const card=el('[data-lot="'+i+'"]')
      if(!card)return
      if(pin)card.querySelector('[data-block=pin]').click()
      else{
        mark(model.report.lots[i],add)
        panel.scrollTop=0
      }
      return
    }
    if(!inside(s.city,p)||model.end)return
    if(!model.start){model.start=p;el('[data-draft] p').textContent='Click the far end of the frontage.';map.redraw();return}
    if(length(model.start,p)<8)return toast('Allow at least 8 m of frontage.')
    setLine(model.start,p)
  }
  function setLine(start,end){
    manual={start,end,side:'right',name:edge?.prefab||'Manual frontage'}
    select(-1,false);frame()
  }
  function frame(){
    const points=model.site||model.options&&strip(model.options)
    if(points)map.fit(extents(points),1.2,true)
  }
  const typeFields=[...form.querySelectorAll('[data-type]')]
  function getMix(){
    const uses=Object.fromEntries(typeFields.filter(f=>+f.value>0).map(f=>[f.dataset.type,+f.value]))
    const total=Object.values(uses).reduce((a,b)=>a+b,0)
    for(const [id] of Object.entries(types))el('[data-pct="'+id+'"]').textContent=uses[id]?Math.round(uses[id]*100/total)+'%':''
    el('.lot-mix summary').textContent=total?'Building mix · '+Object.keys(uses).map(id=>types[id]).join(', '):'Mix building types'
    const collections=filters.weights()
    const groups=filters.groupWeights?.()
    return total||collections||groups?{...(total?{uses}:{}),collections,groups}:undefined
  }
  function preferences(){
    return {filters:filters.value(),character:fields.character.value.trim(),use:'any',mix:getMix(),
      ...(fields.maxFloors.value?{maxFloors:+fields.maxFloors.value}:{})}
  }
  function applyStyle(style){
    filters.set(style?.filters,style?.mix?.collections,style?.mix?.groups)
    fields.character.value=style?.character??''
    for(const field of typeFields)field.value=style?.mix?.uses?.[field.dataset.type]??(field.dataset.type===style?.use?1:'')
    getMix()
    fields.maxFloors.value=style?.maxFloors??''
  }
  function options(z){
    const o={start:z.start,end:z.end,side:z.side,depth:z.depth||+fields.depth.value,setback:+fields.setback.value,
      spacingM:+fields.spacingM.value,maxCount:+fields.maxCount.value,query:fields.query.value,...preferences(),
      title:((area?.name||z.name||'Street')+' · Frontage').slice(0,120)}
    o.polygon=z.polygon??strip(o)
    return o
  }
  function dirty(preserveStyle=false){
    if(!zone())return
    clearHistory()
    if(preserveStyle!==true)custom=true
    const newlyDirty=model.zones.some(z=>!z.dirty)
    for(const z of model.zones)z.dirty=true
    if(manual)manual.dirty=true
    if(requesting)cancel()
    if(newlyDirty)zoneList()
    if(!form.checkValidity())return
    model.options=options(zone())
    if(model.report){
      status.textContent='Settings changed. Find buildings again to apply them.'
      if(button('save'))button('save').disabled=true
    }
    map.redraw()
  }
  function fillControls(){
    const all=button('all'),ready=model.zones.every(z=>z.row&&!z.dirty)
    // Find buildings applies changed site preferences to the entire preview.
    // Avoid a second, identical action while those changes are pending.
    all.hidden=model.zones.length<2||(!filling&&model.zones.some(z=>z.dirty))
    all.textContent=filling?'Stop':ready?'Shuffle all':'Fill all zones'
    all.disabled=requesting&&!filling
  }
  function zoneList(){
    const lots=rows().flatMap(z=>z.dirty?[]:z.row?.lots??[])
    const counts=new Map()
    for(const l of lots)counts.set(useOf(l),(counts.get(useOf(l))??0)+1)
    el('.lot-key').innerHTML=Object.keys(fill).filter(k=>counts.has(k)).map(k=>
      '<span><i style="background:'+fill[k]+'"></i>'+counts.get(k)+' '+(types[k]||'Unclassified')+'</span>').join('')
    zonePick.replaceChildren(...model.zones.map((z,i)=>new Option(streetLetter(i)+' · Faces '+direction(z)+' · '+z.name+' · '+format(z.lengthM)+(z.dirty?' · Pending':z.row?' · '+z.row.lots.length+(z.row.lots.length===1?' lot':' lots'):''),String(i))))
    zonePick.selectedIndex=model.active
    el('[data-count]').textContent=model.zones.length+' street '+(model.zones.length===1?'edge':'edges')
    button('prev').disabled=button('next').disabled=model.zones.length<2
    fillControls()
  }
  function select(index,auto=true){
    // Inspecting a street while the block fills must not discard the queue.
    if(!filling)cancel()
    clear()
    model.active=index
    const z=zone()
    Object.assign(model,{start:z.start,end:z.end,side:z.side,fitSettings:z.fitSettings??null})
    if(!custom)applyStyle(area?.buildingStyle||z.buildingStyle)
    el('[data-location]').textContent=area?.name||z.styleSource||''
    form.hidden=true
    el('[data-draft]').hidden=true
    el('[data-manual]').hidden=index>=0
    el('[data-distance]').textContent=format(length(z.start,z.end))+' · '+z.side
    const basis=z.evidence==='painted-cells'?'Painted cells':z.evidence==='planned-road'?'Planned street':({road:'Estimated road edge',zoning:'Saved zoning grid',boundary:'Boundary only · verify road access'}[z.source]||'Manual frontage')
    el('[data-source]').textContent=basis+' · '+(z.depth||+fields.depth.value)*8+' m deep'
    zoneList()
    form.hidden=false
    naming(false)
    model.options=options(z)
    panel.scrollTop=0
    if(z.row)display(z.row)
    else if(auto)find(false)
    if(z.dirty&&z.row){
      if(button('save'))button('save').disabled=true
      status.textContent='Previous preview. Find buildings again to apply your changes.'
    }
    map.redraw()
  }
  // A different street may claim a shared corner without changing the far
  // side of the block. Keep exact matches and refuse to drop a protected row.
  function keepRows(next){
    for(const [i,old] of model.zones.entries()){
      if(!old.row)continue
      const z=next.find(z=>z.id===old.id&&JSON.stringify(z.polygon)===JSON.stringify(old.polygon))
      if(z)Object.assign(z,{row:old.row,dirty:old.dirty,fitSettings:old.fitSettings})
      else if(old.row.lots.some(l=>l.pinned||l.lockedFields?.length))
        throw Error('Street '+streetLetter(i)+' has pinned choices. Unpin them to move that corner.')
    }
  }
  async function detect(points,realign=false,pattern=filters.pattern()){
    model.faceStreet(false)
    cancel()
    if(!realign)clear()
    const id=++generation
    status.textContent='Finding open street edges…'
    try{
      const mode=frontageMode.value,depth=+fields.depth.value
      const choice=realign&&model.orientations[orient.value]
      const preferred=realign?(choice?[choice.start,choice.end]:undefined):model.preferred
      const data=await api('lot-zones',{snapshot,revision,options:{points,depth,preferred,
        ...(pattern==='rows'?{pattern}:{}),
        ...(mode==='auto'?{}:{frontageMode:mode})}})
      if(!current(id))return
      const {zones,warnings,orientations=[]}=data
      if(realign){
        if(preferred&&!zones.some(z=>z.preferred))
          throw Error('No open lots on that edge. The previous layout is unchanged.')
        keepRows(zones)
        clear()
      }
      model.pattern=pattern
      model.requestedDepth=depth
      model.frontageMode=mode
      const saved=zones.filter(z=>z.source==='zoning').length
      const label=data.gridSource==='painted-cells'?'Painted':'Game'
      source.textContent=!zones.length?sourceLabel():!saved?'Estimated grid':saved===zones.length?label+' grid':label+' + estimated'
      model.orientations=orientations
      orient.parentElement.hidden=!orientations.length
      orient.replaceChildren(new Option(data.gridSource==='saved-grid'&&mode!=='estimated'?'Game grid':'Automatic',''),
        ...orientations.map((o,i)=>new Option(orientationLabel(o,zones),i)))
      model.preferred=zones.some(z=>z.preferred)?preferred:undefined
      const match=model.preferred?orientations.findIndex(o=>length(o.start,preferred[0])<.05&&length(o.end,preferred[1])<.05):-1
      model.orientationIndex=match<0?'':String(match)
      orient.value=model.orientationIndex
      Object.assign(model,{site:points,draft:[],drawing:null,cursor:null,zones,active:-1,start:null,end:null})
      updateHistory()
      manual=null
      el('[data-draft]').hidden=true
      el('[data-sites]').hidden=false
      el('.zone-select').hidden=!zones.length
      el('[data-source]').textContent=''
      el('[data-notes]').open=el('[data-notes]').open||!zones.length
      el('[data-notes] small:last-child').textContent=warnings.join(' ')
      for(const b of panel.querySelectorAll('.lot-tools button'))b.setAttribute('aria-pressed','false')
      zoneList()
      if(!realign)frame()
      if(!zones.length){
        form.hidden=true
        naming(false)
        status.textContent=warnings.join(' ')||'No street edge found. Draw a longer street line.'
        return
      }
      const first=zones.some(z=>z.preferred)?zones.findIndex(z=>z.preferred):zones.reduce((a,z,i)=>z.lengthM>zones[a].lengthM?i:a,0)
      // Every street gets a preview. Previously only visiting a zone created
      // its row, leaving the rest of the site empty in both map projections.
      select(first,false)
      if(zones.some(z=>!z.row||z.dirty))find(false,zones.length>1)
    }catch(error){
      if(id===generation){
        frontageMode.value=model.frontageMode??'auto'
        orient.value=model.orientationIndex??''
        status.textContent=error.message
        if(realign)toast(error.message)
      }
    }
  }
  frontageMode.onchange=()=>{
    if(locked()){
      frontageMode.value=model.frontageMode??'auto'
      status.textContent='Release building and property pins before changing how streets are detected.'
      return
    }
    model.preferred=model.orientationIndex=undefined
    detect(model.site)
  }
  function face(index){
    const value=String(index)
    model.faceStreet(false)
    orient.value=model.orientationIndex??''
    if(building||value===orient.value||changed())return
    orient.value=value
    detect(model.site,true)
  }
  orient.onchange=()=>face(orient.value)
  function lockLabels(lot){
    const f=lot.facets??{}
    return {package:'Pack',group:f.groupId&&'Group',use:f.rowUse&&'Use',zone:f.zoneName&&'Zone',
      density:f.density&&f.density!=='unknown'&&'Density',frontage:(f.access||f.position&&f.position!=='unknown')&&'Access',size:'Size'}
  }
  function properties(lot){
    const fields=lockLabels(lot)
    return '<details class="lot-locks" name="lot-panel"><summary>'+icon('lock-keyhole')+'</summary>'+
      '<div class="lot-drawer"><b>Keep properties</b><div>'+
      Object.entries(fields).filter(([,label])=>label).map(([key,label])=>'<label><input type="checkbox" data-lock="'+key+'" '+(lot.lockedFields?.includes(key)?'checked':'')+'> '+label+'</label>').join('')+
      '</div><small>Keep these traits when shuffling. Pin keeps the whole building.</small></div></details>'
  }
  function gallery(r,fit){
    if(!r.lots.length)return btn('relax','Clear filters and retry')
    const first=r.lots[0]
    const pack=first.item.assetRef.packageName
    const shared=pack&&r.lots.every(l=>l.item.assetRef.packageId===first.item.assetRef.packageId)
    const common=first.warnings.filter(w=>r.lots.length>1&&r.lots.every(l=>l.warnings.includes(w)))
    return '<div class="lot-gallery-head"><b>'+esc(shared?pack:'Street buildings')+'</b><span>'+r.lots.length+'</span>'+
      '<details><summary title="Selection tips" aria-label="Selection tips">'+icon('circle-help')+'</summary>'+
      '<small>'+r.matched+' size matches. Select photos to build a selection. On the map, Shift-click to add and Ctrl-click to pin.'+
      (fit?'':' Drag a selected building or its gold handle to move or rotate it.')+'</small></details></div>'+
      common.map(w=>'<small class="lot-caution">'+icon('triangle-alert')+esc(w)+'</small>').join('')+
      '<div class="lot-gallery">'+r.lots.map((lot,i)=>{
        const name=lot.facets?.displayName||lot.name,source=lot.item.assetRef.packageName||lot.facets?.zoneName
        const label=[name,source].filter(Boolean).join(' · ')
        const warnings=lot.warnings.filter(w=>!common.includes(w))
        const note=warnings.length?warnings.join(' · '):'Building details'
        const bearing=Math.round(lot.pose?.bearing??r.bearing)%360+'°'
        return '<article data-lot="'+i+'"><div class="lot-photo"><figure><img hidden><figcaption></figcaption></figure>'+
          '<button type="button" data-block="pick" title="'+esc(label)+'" aria-label="Select lot '+(i+1)+' · '+esc(label)+'">'+
          '<span class="lot-number">'+(i+1)+'</span><span class="lot-tick">'+icon('check')+'</span>'+
          '<span class="lot-caption'+(shared?' fallback-only':'')+'">'+esc(shared?name:source||name)+'</span></button></div>'+
          '<div class="lot-card-actions">'+cardTool('pin','pin','Pin building')+cardTool('swap','replace','Swap building')+'</div>'+
          (lot.measured?'<small class="lot-pose">'+bearing+' · '+format(lot.measured.streetEdgeM)+' from street edge'+
            (lot.measured.nearestLot?' · '+format(lot.measured.nearestGapM)+' to lot '+Number(lot.measured.nearestLot):'')+'</small>':'')+
          properties(lot)+'<details name="lot-panel" class="lot-info"><summary title="'+esc(note)+'" aria-label="Building details'+(warnings.length?' · '+esc(note):'')+'">'+
          (warnings.length?'<span class="lot-caution">'+icon('triangle-alert')+'</span>':icon('info'))+'</summary>'+
          '<div class="lot-drawer"><div class="row"><b>'+esc(name)+'</b>'+cardTool('copy','copy','Copy prefab name')+'</div>'+
          '<small>'+esc(source)+' · '+format(lot.spanM)+' × '+format(lot.depthM)+' · '+bearing+'</small>'+
          '<small>'+esc(facetLabel(lot.facets)||lot.useEvidence)+'</small>'+
          (lot.hits.length?'<small>Matched '+esc(lot.hits.join(', '))+'</small>':'')+
          '<small data-model>'+(lot.namedFloors?lot.namedFloors+' floors in name':'Height unknown')+'</small>'+
          warnings.map(w=>'<small class="block-warn">'+esc(w)+'</small>').join('')+
          '<small class="lot-id">'+esc(lot.name)+'</small></div></details></article>'
      }).join('')+'</div>'
  }
  function display(r,replaceIndex){
    filters.automatic(r.autoStyle?.name)
    model.report=r;model.fit=r.fit??null
    model.fitRevision=(model.fitRevision??0)+1
    zoneList()
    const fit=r.fit?.adjustedCount
    const positioned=r.lots.filter(l=>l.pose).length
    const yards=(r.spacingM||0)*Math.max(0,r.lots.length-1)
    status.textContent=r.lots.length+(r.lots.length===1?' lot · ':' lots · ')+
      (positioned?positioned+' manually positioned':format(r.lengthM-r.gapM)+' filled · '+
        (yards?format(yards)+' spacing · ':'')+format(Math.max(0,r.gapM-yards))+' open'+
        (fit?' · '+fit+' adjusted':''))
    result.innerHTML='<div class="block-actions">'+btn('again','Shuffle street')+
      (r.action?'<button class="primary" data-block="save">Review street</button>':'')+'</div>'+
      (r.warnings||[]).map(w=>'<p class="block-warn">'+esc(w)+'</p>').join('')+
      (fit?'<small>Fitted preview only. Turn off Unsquare and search again for rectangular pins.</small>':'')+
      gallery(r,fit)+(positioned?'':'<div data-composition></div>')
    if(r.lots.length&&!positioned){
      const z=zone()
      model.fitSettings=z.fitSettings??={open:false,fitted:true,verify:!!fields.autoFit?.checked,maxDistortionPercent:12,overflowM:2,clearanceM:0}
      mountFit(result,model,model.options.polygon,!!z.polygon,()=>{map.redraw();s.drawModel?.()},unsquare?options=>api('extension',{id:'unsquare',options,snapshot,revision}):null)
    }
    selection()
    for(const input of result.querySelectorAll('[data-lock]'))input.onchange=()=>{
      const card=input.closest('[data-lot]'),lot=r.lots[+card.dataset.lot]
      if(requesting){input.checked=!input.checked;return}
      lot.lockedFields=[...card.querySelectorAll('[data-lock]:checked')].map(v=>v.dataset.lock)
      selection()
    }
    result.querySelectorAll('[data-lot]').forEach((card,i)=>{
      const lot=r.lots[i]
      mountTagEditor(card.querySelector('.lot-info .lot-drawer'),lot.item.assetRef,{snapshot,manualTags:lot.manualTags,onSave:tags=>{
        lot.manualTags=tags;filters.reload()
      }})
    })
    model.refreshArt()
    updateJump()
    if(replaceIndex!=null)el('[data-lot="'+replaceIndex+'"] [data-block=swap]')?.focus({preventScroll:true})
    map.redraw()
  }
  function payload(z,shuffle,only){
    const lots=z.row?.lots??[]
    // An unpinned custom pose is released when that building participates
    // in a shuffle. A targeted shuffle of its neighbors must leave it alone.
    const held=only?lots.map(l=>l.pose&&!l.selected?{...l,pinned:true}:l):lots
    const state=rowShuffle(held,{snapshot,revision,variant:z.row?.variant,selectedOnly:only})
    const input=options(z)
    if(!custom&&z!==zone()){
      const style=area?.buildingStyle||z.buildingStyle
      Object.assign(input,{mix:undefined,filters:{},use:'any',maxFloors:undefined,character:''},style)
    }
    const shape=z.fitSettings
    if(shape)input.shape={maxDistortionPercent:shape.maxDistortionPercent,clearanceM:shape.clearanceM,overflowM:shape.overflowM===2?undefined:shape.overflowM}
    return {snapshot,revision,unsquare:!!fields.autoFit?.checked,options:{...input,
      ...state,previous:shuffle?state.previous:[],
      nearby:model.zones.filter(v=>v!==z&&v.row&&!v.dirty).flatMap(v=>v.row.lots.map(l=>l.assetId)).slice(-128),
      variant:shuffle?state.variant:Math.max(0,model.zones.indexOf(z))}}
  }
  async function find(shuffle=false,all=false,only=false,edit=null){
    if(building||requesting||!zone()||!form.reportValidity())return
    if(changed()){status.textContent='Map changed. Reopen the site.';return}
    if(custom&&!shuffle&&!only&&!edit&&model.site&&!locked()&&filters.pattern()!==(model.pattern??'auto'))
      return detect(model.site,true)
    const id=++generation
    if(!shuffle&&!only&&!edit&&model.zones.length>1&&model.zones.some(z=>z.dirty))all=true
    requesting=true;search.disabled=true;filling=all
    historyControls()
    fillControls()
    const reroll=all&&model.zones.every(z=>z.row&&!z.dirty)
    const queue=only?rows().filter(z=>z.row?.lots.some(l=>l.selected&&!l.pinned)):all?[zone(),...model.zones.filter(z=>z!==zone())]:[zone()]
    let failed=0,reason='',replaced=0,total=0
    for(const [i,z] of queue.entries()){
      status.textContent=all?'Filling '+(i+1)+' of '+queue.length+' zones…':'Matching local buildings to this street…'
      try{
        if(all&&!reroll&&z.row&&!z.dirty)continue
        const data=payload(z,shuffle||reroll,only)
        if(edit){
          // Freeze every choice for this validation request only. A drag must
          // never silently reroll the neighbors or promote a stale proposal.
          const held=z.row.lots.map((l,i)=>({...l,pinned:true,pose:i===edit.index?edit.pose:l.pose}))
          Object.assign(data.options,rowShuffle(held,{snapshot,revision}),{selectionOnly:true,variant:z.row.variant})
          data.unsquare=false
          status.textContent='Checking the new position…'
        }
        const r=await api('block-plan',data)
        if(!current(id)||r.snapshot!==snapshot||r.revision!==revision)break
        if(edit){
          const old=z.row.lots
          if(r.lots.length!==old.length||r.lots.some((l,i)=>l.assetId!==old[i].assetId||l.version!==old[i].version||l.offsetM!==old[i].offsetM))
            throw Error('Street changed. Reopen the row before moving buildings.')
          for(const [i,l] of r.lots.entries()){
            l.pinned=i===edit.index?(edit.pinned??!!edit.pose):old[i].pinned
            l.selected=old[i].selected
          }
        }
        if(only)for(const l of r.lots){
          const old=z.row.lots.find(v=>v.offsetM===l.offsetM)
          if(old?.pose&&!old.selected)l.pinned=old.pinned
          l.selected=!!old?.selected
          if(l.selected&&!l.pinned){total++;if(old.assetId!==l.assetId)replaced++}
        }
        if(edit||only)r.nextShuffle=rowShuffle(r.lots,{snapshot,revision,variant:r.variant})
        if(edit){
          const {index,replay}=edit,old=z.row.lots[index]
          if(replay)replay.pop()
          else future.length=0
          const destination=replay===past?future:past
          destination.push({index,pose:old.pose??null,pinned:!!old.pinned})
          if(destination.length>40)destination.shift()
          historyRow=r
        }else clearHistory()
        z.row=r;z.dirty=false
        if(z===zone()){
          model.options=data.options
          display(r)
        }else{zoneList();map.redraw()}
      }catch(err){
        failed++;reason=err.message
        if(!current(id))break
      }
    }
    if(generation!==id)return
    if(changed())status.textContent='Map changed. Reopen the site.'
    else if(only&&!failed){
      selection()
      status.textContent='Changed '+replaced+' of '+total+' selected.'+(replaced<total?' No matching alternative for the rest.':' Other addresses stayed fixed.')
    }
    else if(all){
      const ready=model.zones.filter(z=>!z.dirty&&z.row?.lots.length)
      const count=ready.reduce((n,z)=>n+z.row.lots.length,0)
      status.textContent=count+' lots across '+ready.length+' of '+queue.length+' zones.'+
        (failed?' '+failed+' failed. '+reason:'')
    }
    else if(failed){status.textContent=reason;if(edit)toast(reason)}
    requesting=filling=false;search.disabled=false
    historyControls()
    if(edit)map.redraw()
    fillControls()
    if(!failed&&!shuffle&&!edit&&!only&&!reroll&&!zone()?.dirty&&!result.querySelector('.lotFit[open]'))showGallery()
    if(!all&&shuffle&&model.report?.lots.every(l=>l.pinned)&&model.report?.lots.length)status.textContent='All buildings pinned. Unpin one to change it.'
  }
  zonePick.onchange=()=>select(+zonePick.value)
  form.oninput=e=>{
    const structural=dimensions.includes(e.target.name)
    if(e.target===fields.depth&&model.site)return
    if(structural){activeLayout='';showLayouts()}
    dirty(structural)
  }
  form.onchange=e=>{
    if(e.target===fields.depth&&model.site&&fields.depth.checkValidity()){
      if(locked()){
        fields.depth.value=model.requestedDepth
        status.textContent='Unpin buildings before changing zone depth.'
        return
      }
      activeLayout='';showLayouts()
      detect(model.site)
    }
    if(e.target===fields.autoFit){
      if(model.fitSettings)model.fitSettings.verify=e.target.checked
      find()
    }
  }
  form.onsubmit=e=>{e.preventDefault();find()}
  panel.onclick=async e=>{
    const key=e.target.dataset.keep
    if(key&&!requesting){
      const lots=selectedLots(),clear=lots.every(l=>l.lockedFields?.includes(key))
      for(const l of lots){
        const locks=new Set(l.lockedFields)
        if(clear)locks.delete(key);else locks.add(key)
        l.lockedFields=[...locks]
      }
      return selection()
    }
    const op=e.target.closest('button')?.dataset.block
    if(!op||building)return
    if(op==='gallery'){
      if(jump.classList.contains('at-gallery'))panel.scrollTop=0
      else showGallery()
      return
    }
    if(op==='pause')return model.pause()
    if(op==='close'){
      if(!locked()||confirm('Discard this preview and its pinned choices? Use Pause to keep them in this tab.'))close()
      return
    }
    if(op==='all'&&requesting){
      cancel();status.textContent='Stopped. Finished zones are still visible.';return
    }
    if(['polygon','lasso','draw'].includes(op))return draw(op)
    if(op==='finish')return model.finish()
    if(op==='undo')return model.undo()
    if(op==='frame'){return frame()}
    if(op==='face')return model.faceStreet(!model.facing)
    if(op==='next'||op==='prev')return select((model.active+(op==='next'?1:-1)+model.zones.length)%model.zones.length)
    if(op==='resetMix'){for(const field of typeFields)field.value='';getMix();dirty();return}
    if(op==='flip'){
      if(locked())return toast('Release building and property pins before flipping the frontage.')
      manual.side=manual.side==='right'?'left':'right';manual.row=null
      select(-1,false);frame();return
    }
    if(op==='relax'){
      custom=true;applyStyle(null);fields.query.value='';return find()
    }
    if(requesting)return
    if(op==='resetSelected'&&!zone().dirty){
      const index=model.report.lots.findIndex(l=>l.selected&&l.pose)
      if(index>=0)return find(false,false,false,{index,pose:null})
    }
    if(op==='pick')return mark(model.report.lots[+e.target.closest('article').dataset.lot],true)
    if(op==='reroll')return find(true,false,true)
    if(op==='deselect'||op==='pinSelection'){
      const selected=selectedLots(),pin=!selected.every(l=>l.pinned)
      for(const l of selected)if(op==='deselect')l.selected=false;else setPin(l,pin)
      return selection()
    }
    if(op==='again'||op==='all')return find(op==='again',op==='all')
    if(op==='pin'){
      const article=e.target.closest('article'),lot=model.report.lots[+article.dataset.lot]
      setPin(lot,!lot.pinned)
      return selection()
    }
    if(op==='swap'){
      const i=Number(e.target.closest('article').dataset.lot)
      const r=model.report
      const {alternatives,...old}=r.lots[i]
      if(old.pinned||old.lockedFields?.length)return
      clearHistory()
      const [next,...others]=alternatives
      r.lots[i]={...next,selected:old.selected,pinned:false,alternatives:[...others,old]}
      if(r.action?.op==='proposeGroup')r.action.items[i]=next.item
      else if(r.action)r.action={op:'propose',...next.item}
      model.hover=i
      display(r,i)
    }
    if(op==='copy'){
      try{await copyText(model.report.lots[+e.target.closest('article').dataset.lot].name);toast('Building name copied.')}
      catch{toast('Could not copy. Select the building name instead.')}
    }
    if(op==='save'&&model.report?.action&&!zone().dirty){
      if(model.fit?.adjustedCount||result.querySelector('.lotFit[open]'))return toast('Close the shape study to review the original lots.')
      if(changed())return toast('Plan changed. Reopen the block before saving.')
        building=true
      const ok=await send(model.report.action)
      building=false
      if(!ok)return
      if(model.zones.length>1){
        revision=s.plan.revision
        model.zones.splice(model.active,1)
        s.layers.review=s.layers.buildings=true
        select(Math.min(model.active,model.zones.length-1))
        toast('Row added for review. Remaining zones are still editable.')
        return
      }
      close()
      s.tab='Plans';s.reviewSet='';s.filter='';s.layers.review=s.layers.buildings=true
      choose(s.plan.focus);frame()
      toast('Added the row for review. Undo removes the proposal.')
    }
  }
  function highlight(e){
    const item=e.target.closest('article[data-lot]')
    model.hover=item?Number(item.dataset.lot):-1
    map.redraw()
  }
  result.onmouseover=result.onfocusin=highlight
  result.onmouseleave=()=>{model.hover=-1;map.redraw()}
  if(area){
    el('[data-draft]').hidden=form.hidden=true
    detect(area.points)
  }else if(edge){
    const c=edge.cubics[0]
    setLine(c[0],c[3])
  }else draw('polygon')
}

export function paintBlock(ctx,s,screen){
  const b=s.blockPick
  if(!b)return
  ctx.save();ctx.setLineDash([])
  function polygon(points,color,edge,width,close=true){
    ctx.beginPath()
    points.forEach((q,i)=>ctx[i?'lineTo':'moveTo'](...screen(q)))
    if(close)ctx.closePath()
    if(color){ctx.fillStyle=color;ctx.fill()}
    ctx.lineWidth=width;ctx.strokeStyle=edge;ctx.stroke()
  }
  function badge(p,text,active=false,radius=11){
    const [x,y]=screen(p)
    ctx.beginPath();ctx.arc(x,y,radius,0,Math.PI*2);ctx.fillStyle=active?'#a44c18':'#123f40';ctx.fill()
    ctx.strokeStyle='white';ctx.lineWidth=radius<10?1:2;ctx.stroke()
    ctx.font='bold '+Math.min(12,Math.round(radius*1.35))+'px Segoe UI';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillStyle='white';ctx.fillText(text,x,y)
  }
  function arrow(f,color,offset=0){
    const {start:a,end:d}=f,p=mid(a,d),[x,y]=screen(p),k=4/length(a,d)
    // Project the outward normal too, so the arrow still points out of
    // the parcel when the camera is tilted or rotated.
    const [u,v]=screen([p[0]+(d[1]-a[1])*k,p[1]-(d[0]-a[0])*k])
    ctx.save()
    ctx.translate(x,y);ctx.rotate(Math.atan2(v-y,u-x));ctx.translate(offset,0)
    ctx.lineWidth=1.5;ctx.strokeStyle='#fff';ctx.fillStyle=color
    if(!offset){
      ctx.beginPath();ctx.arc(0,0,11,0,2*Math.PI);ctx.fill();ctx.stroke()
      ctx.strokeStyle='#fff';ctx.lineWidth=2;ctx.lineCap='round'
      ctx.beginPath();ctx.moveTo(-5,0);ctx.lineTo(5,0);ctx.moveTo(0,-5);ctx.lineTo(5,0);ctx.lineTo(0,5);ctx.stroke()
    }else{
      ctx.beginPath();ctx.moveTo(-3,-6);ctx.lineTo(4,0);ctx.lineTo(-3,6);ctx.closePath()
      ctx.fill();ctx.stroke()
    }
    ctx.restore()
  }
  function spacingGuide(){
    const study=b.spacingStudy,p=b.report?.placement
    if(!study?.detail.open||study.row!==b.report||!p||b.dragHint||b.facing||b.fit?.adjustedCount||b.zones[b.active]?.dirty)return
    const {fronts,lotSetbackM,betweenM}=study.spacing
    const at=(x,d)=>p.origin.map((v,i)=>v+p.along[i]*x+p.back[i]*(d-lotSetbackM))
    const view=s.orbiting?s.projection.view():null
    ctx.save()
    ctx.lineCap='round'
    function mark(a,d,dashed=false){
      ctx.beginPath();ctx.moveTo(...a);ctx.lineTo(...d)
      ctx.setLineDash(dashed?[3,3]:[])
      ctx.lineWidth=dashed?3:5;ctx.strokeStyle='#fffc';ctx.stroke()
      ctx.lineWidth=dashed?1.5:3;ctx.strokeStyle=dashed?'#163e40':'#0077a1';ctx.stroke()
    }
    let label
    for(const [i,f] of fronts.entries()){
      if(!f)continue
      const h=view&&s.projection.entry(b.report.lots[i])?.base
      const pixel=q=>!view?screen(q):h!=null&&view.inFront(q,h)?view.screen(q,h):null
      const a=pixel(at(f.startM,f.setbackM)),d=pixel(at(f.endM,f.setbackM))
      if(!a||!d||length(a,d)<6)continue
      const street=pixel(at((f.startM+f.endM)/2,0))
      if(street)mark(street,mid(a,d),true)
      mark(a,d)
      const gap=betweenM[i-1]
      if(gap>0){
        const prev=pixel(at(fronts[i-1].endM,f.setbackM))
        if(!prev)continue
        mark(prev,a,true)
        const anchor=mid(prev,a)
        const x=f.startM-gap/2,edge=pixel(at(x,0)),outside=pixel(at(x,-2))
        if(!edge||!outside||length(edge,outside)<.1)continue
        if(anchor[0]>=0&&anchor[1]>=0&&anchor[0]<ctx.canvas.clientWidth&&anchor[1]<ctx.canvas.clientHeight&&
          (!label||gap<label.gap)){
          const unit=outside.map((v,k)=>(v-edge[k])/length(edge,outside))
          const reach=32+40*Math.abs(unit[0])
          label={gap,anchor,at:edge.map((v,k)=>v+unit[k]*reach)}
        }
      }
    }
    if(label){
      mark(label.anchor,label.at,true)
      ctx.setLineDash([])
      paintReadout(ctx,label.at,'≈ '+label.gap+' m gap',false,true)
    }
    ctx.restore()
  }
  function activeBadge(){
    if(b.facing||!b.site||b.active<0)return
    const z=b.zones[b.active]
    if(length(screen(z.start),screen(z.end))<24)return
    badge(mid(z.start,z.end),streetLetter(b.active),true,s.orbiting?9:11)
    arrow(z,'#a44c18',15)
  }
  function faceGuide(){
    if(!b.facing)return
    const highlight=(f,i)=>{
      const over=i===b.streetHover
      const color=over?'#076da7':String(i)===b.orientationIndex?'#a44c18':'#07695c'
      const line=[f.start,f.end]
      ctx.save()
      if(f.source==='road'&&s.city.zoning?.grid)ctx.setLineDash([8,4])
      polygon(line,null,'#fff',over?10:7,false)
      polygon(line,null,color,over?7:4,false)
      ctx.restore()
      if(over||length(...line.map(p=>screen(p)))>=22)arrow(f,color)
    }
    b.orientations.forEach(highlight)
    const f=b.orientations[b.streetHover]
    if(f){
      highlight(f,b.streetHover)
      paintReadout(ctx,screen(mid(f.start,f.end)),orientationLabel(f,b.zones))
    }
  }
  if(b.drawing){
    const pts=b.cursor&&b.draft.length?[...b.draft,b.cursor]:b.draft
    if(pts.length>1)polygon(pts,'#188f7333','#166653',2.5,pts.length>2)
    if(b.drawing==='polygon')b.draft.forEach((p,i)=>badge(p,i+1,i===0))
    ctx.restore();return
  }
  if(s.orbiting){
    if(b.site){ctx.setLineDash([5,5]);polygon(b.site,null,'#20545288',1.2);ctx.setLineDash([])}
    const zones=b.zones.length?b.zones:[{row:b.report,polygon:b.options&&strip(b.options),start:b.start,end:b.end}]
    for(const [zi,z] of zones.entries()){
      const active=b.active===zi||!b.site
      if(!z.polygon){if(z.start)badge(z.start,'A');continue}
      if(!z.row?.lots.length)polygon(z.polygon,active?'#f4c36338':'#a5c6d044','#28575a',1.3)
      polygon([z.start,z.end],null,active?'#dd7018':'#1d6265',active?3:1.6,false)
      if(!b.facing&&!active&&b.site&&length(screen(z.start),screen(z.end))>24)badge(mid(z.start,z.end),streetLetter(zi),false,9)
      for(const [i,l] of (z.row?.lots??[]).entries()){
        const hover=active&&i===b.hover,locked=l.pinned||l.lockedFields?.length
        const shape=(active?b.fit:z.row.fit)?.lots[i]?.outline??l.outline
        if(hover||l.selected||locked){
          polygon(shape,l.selected?'#1589c52a':null,locked?'#bf5b15':l.selected?'#006cc5':'#0f786a',3)
          badge(quadPoint(shape,.5,.5),locked?'◆':i+1,locked,9)
        }
      }
    }
    spacingGuide();activeBadge();faceGuide();b.paintControl?.(ctx)
    ctx.restore();return
  }
  function paintRoof(lot,fit){
    const roof=b.roofs?.get(modelKey(lot.item.assetRef))
    if(!roof)return
    const corners=(fit?.adjusted?fit.outline:lot.outline).map(p=>screen(p))
    if(fit?.adjusted)return fittedRoof(ctx,corners,roof)
    const {n,mask}=roof
    if(!roof.image){
      const image=document.createElement('canvas')
      image.width=image.height=n
      const fill=image.getContext('2d'),pixels=fill.createImageData(n,n)
      for(let j=0;j<mask.length;j++)if(mask[j])pixels.data.set([31,64,72,192],j*4)
      fill.putImageData(pixels,0,0);roof.image=image
    }
    const [[x,y],[u,v],,[a,d]]=corners
    ctx.save()
    ctx.transform((u-x)/n,(v-y)/n,(a-x)/n,(d-y)/n,x,y)
    ctx.drawImage(roof.image,0,0)
    ctx.restore()
  }
  if(b.site){
    ctx.setLineDash([5,4]);polygon(b.site,'#ffffff25','#123f40',1.6);ctx.setLineDash([])
    for(const [i,z] of b.zones.entries()){
      const active=i===b.active
      polygon(z.polygon,active?'#ffd47677':z.source==='zoning'?'#51ae9250':'#8cb9dc55',active?'#95531c':'#315b61',active?2.3:1.2)
      polygon([z.start,z.end],null,active?'#b45721':'#123f40',3,false)
      if(!active&&z.row)for(const [j,lot] of z.row.lots.entries()){
        if(lot.plot?.length)polygon(lot.plot,fill[useOf(lot)]+'aa',lot.selected?'#006cc5':lot.pinned?'#a44c18':'#ffffff',lot.selected||lot.pinned?2:1)
        paintRoof(lot,z.row.fit?.lots[j])
      }
      const [x,y]=screen(z.start),[u,v]=screen(z.end)
      if(!b.facing&&!active&&Math.hypot(u-x,v-y)>20)badge(mid(z.start,z.end),streetLetter(i))
    }
  }
  if(!b.start){faceGuide();ctx.restore();return}
  if(b.options&&!b.site)polygon(strip(b.options),'#39b4994a','#0c7969',1.5)
  if(b.fit&&b.fitBoundary)polygon(b.fitBoundary,null,'#0c7969',2.5)
  if(!b.site){
    if(b.end)polygon([b.start,b.end],null,'#124d4c',3,false)
    badge(b.start,'A')
    if(b.end)badge(b.end,'B')
  }
  for(const [i,lot] of (b.report?.lots||[]).entries()){
    const on=i===b.hover||lot.selected
    const fit=b.fit?.lots[i],outline=fit?.outline??lot.outline
    if(lot.plot?.length)polygon(lot.plot,'#f2f3dd99','#37574b',1.5)
    polygon(outline,fit?.blocked?'#ffb9a0ba':on?'#ffbb6adb':fill[useOf(lot)]+'ed',fit?.blocked?'#ac462c':on?'#a44c18':'#154f49',on?3:1.5)
    paintRoof(lot,fit)
    if(fit?.adjusted){
      ctx.setLineDash([4,4]);polygon(lot.outline,null,'#804510',1.5);ctx.setLineDash([])
    }
    polygon(outline.slice(0,2),null,'#ffca70',4,false)
    const [a,d]=outline.slice(0,2).map(p=>screen(p))
    const radius=Math.min(11,(length(a,d)-2)/2)
    if(radius>=6||lot.pinned||on)badge(fit?.adjusted?quadPoint(outline,.5,.5):lot.center,lot.pinned?'◆':i+1,on||lot.pinned||fit?.blocked,Math.max(6,radius))
  }
  spacingGuide();activeBadge();faceGuide();b.paintControl?.(ctx)
  ctx.restore()
}
