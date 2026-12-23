import {verticalProfile} from '/geometry/profile.mjs'
import {analyzeRoute} from '/geometry/index.mjs'
import {sample} from '/spatial.mjs'
import {$,button,esc} from './ui.mjs'
const fixed=n=>Number(n.toFixed(3))
const metres=n=>n==null?'—':n.toFixed(1)+' m'
export function openProfile(s,f,map){
  const options={mode:f.mode,elevation:(x,y)=>sample(s.city,'terrain',x,y),water:(x,y)=>sample(s.city,'water',x,y),step:5}
  const terrain=analyzeRoute(f.cubics,options),ground=terrain.profile
  const length=terrain.length
  if(!length||ground.some(r=>r.elevation==null))throw Error('Elevation data is unavailable for part of this route.')
  const design=structuredClone(f.design||{limit:f.kind==='rail'?.95:6,clearance:f.mode==='bridge'?5:f.mode==='tunnel'?3:0,
    points:[{fraction:0,height:fixed(ground[0].elevation),transition:0},{fraction:1,height:fixed(ground.at(-1).elevation),transition:0}]})
  const box=$('#vertical')
  box.hidden=false
  $('#inspector').hidden=true
  box.innerHTML='<div class="row"><h2>Vertical profile</h2><small>'+esc(f.name)+'</small><div class="spacer"></div>'+button('cancel','x','','','Close profile')+'</div>'+
    '<div class="row wrap"><label>Grade limit (%)<input type="number" id="vLimit" step=".05" min=".05" max="30" value="'+design.limit+'"></label>'+
    '<label>Clearance / cover (m)<input type="number" id="vClear" min="0" max="200" step=".5" value="'+design.clearance+'"></label>'+
    '<label>Alignment<select id="vMode">'+['ground','bridge','tunnel'].map(m=>'<option '+(m===f.mode?'selected':'')+'>'+m+'</option>').join('')+'</select></label></div>'+
    '<canvas id="chart" width="1200" height="272" aria-label="Vertical profile editor"></canvas>'+
    '<small>Click the chart to add a grade point. Green ground · Blue water · Orange alignment</small>'+
    '<div id="stations"></div><div id="report"></div>'+
    '<div class="row wrap">'+button('keepProfile','check',f.status==='accepted'?'Propose profile':'Save profile','primary')+
    button('cancel',null,'Cancel')+'</div>'
  const canvas=$('#chart'),ctx=canvas.getContext('2d')
  let scale,report
  const v=s.vertical={design,mode:f.mode,feature:f}
  function rows(){
    $('#stations').innerHTML='<div class="vrow muted"><span>Distance (m)</span><span>Height (m)</span><span>Transition (m)</span></div>'+
      design.points.map((p,i)=>{
        const end=i===0||i===design.points.length-1
        return '<div class="vrow">'+['fraction','height','transition'].map(k=>'<input aria-label="'+k+' '+i+'" type="number" step="any" data-v="'+i+'" data-key="'+k+'" value="'+(k==='fraction'?fixed(p.fraction*length):p[k])+'" '+(end&&k!=='height'?'disabled':'')+'>').join('')+
          (end?'':'<button type="button" data-remove="'+i+'" aria-label="Remove grade point">×</button>')+'</div>'
      }).join('')
  }
  function plot(){
    const maxMin=vals=>vals.reduce(([l,h],z)=>[Math.min(l,z),Math.max(h,z)],[Infinity,-Infinity])
    const [lo,hi]=maxMin(ground.flatMap(p=>[p.elevation,p.elevation+(p.water||0)]).concat(design.points.map(p=>p.height).filter(Number.isFinite)))
    const pad=Math.max((hi-lo)*.2,3),min=lo-pad,max=hi+pad
    const x=d=>95+1070*d/length,y=h=>226-203*(h-min)/(max-min)
    scale={min,max}
    ctx.clearRect(0,0,1200,272)
    ctx.font='21px "Segoe UI"';ctx.textAlign='right';ctx.fillStyle='#496060'
    for(let i=0;i<=4;i++){
      const h=min+(max-min)*i/4
      ctx.fillText(h.toFixed(1),85,y(h)+6)
      ctx.fillStyle='#d4e0d9';ctx.fillRect(95,y(h),1070,2);ctx.fillStyle='#496060'
      ctx.textAlign=i===4?'right':'left';ctx.fillText(Math.round(length*i/4)+' m',x(length*i/4),259);ctx.textAlign='right'
    }
    function line(rows,height,color,width){
      ctx.beginPath();ctx.strokeStyle=color;ctx.lineWidth=width;ctx.lineJoin='round'
      rows.forEach((p,i)=>ctx[i?'lineTo':'moveTo'](x(p.distance),y(height(p))))
      ctx.stroke()
    }
    if(terrain.waterLength)line(ground,p=>p.elevation+p.water,'#3189b0',3)
    line(ground,p=>p.elevation,'#207050',4)
    if(report)line(report.profile,p=>p.height,'#d86012',5)
    for(const p of design.points){
      if(!Number.isFinite(p.fraction)||!Number.isFinite(p.height))continue
      ctx.beginPath();ctx.arc(x(p.fraction*length),y(p.height),8,0,Math.PI*2);ctx.fillStyle='#bd4916';ctx.fill()
    }
  }
  function update(){
    report=null;v.valid=false
    if(v.mode==='ground'&&$('#vMode').value!=='ground'&&$('#vClear').valueAsNumber===0)
      $('#vClear').value=$('#vMode').value==='bridge'?5:3
    v.mode=$('#vMode').value
    design.limit=$('#vLimit').valueAsNumber
    design.clearance=$('#vClear').valueAsNumber
    const el=$('#report')
    try{
      if(!(design.limit>=.05&&design.limit<=30&&design.clearance>=0&&design.clearance<=200))throw Error('Choose a valid grade limit and clearance.')
      report=verticalProfile(f.cubics,design,{...options,mode:v.mode})
      const earth=v.mode==='ground'?'Cut '+metres(report.cut?Math.abs(report.cut.delta):0)+' · Fill '+metres(report.fill?.delta||0):v.mode==='bridge'?'Minimum clearance '+metres(report.minClearance):'Minimum cover '+metres(report.minCover)
      el.innerHTML='<strong>'+report.maxGrade.toFixed(2)+'% peak · '+earth+'</strong>'+
        report.issues.slice(0,8).map((a,i)=>'<button class="notice" data-problem="'+i+'">'+esc(a.message)+'</button>').join('')+
        '<small>Sampled centerline. Check clearances and structure dimensions in game.</small>'
      v.valid=true
    }catch(e){el.textContent=e.message}
    $('[data-action="keepProfile"]').disabled=!v.valid
    plot()
  }
  box.oninput=e=>{
    const input=e.target
    if(input.dataset.v!=null){
      const k=input.dataset.key
      design.points[Number(input.dataset.v)][k]=input.valueAsNumber/(k==='fraction'?length:1)
    }
    update()
  }
  box.onclick=e=>{
    const {remove,problem}=e.target.dataset
    if(remove!=null){design.points.splice(Number(remove),1);rows();update()}
    if(problem!=null&&report){
      const [x,y]=report.issues[Number(problem)].point
      map.fit([x-180,y-180,x+180,y+180],1.45,true)
    }
  }
  canvas.onclick=e=>{
    if(design.points.length>=100)return
    const rect=canvas.getBoundingClientRect(),x=(e.clientX-rect.left)*1200/rect.width,y=(e.clientY-rect.top)*272/rect.height
    const fraction=(x-95)/1070
    if(fraction<=0||fraction>=1||y<23||y>226||design.points.some(p=>Math.abs(p.fraction-fraction)<.0001))return
    const height=fixed(scale.min+(226-y)*(scale.max-scale.min)/203)
    const j=design.points.findIndex(p=>p.fraction>fraction)
    if(j<=0)return
    const room=Math.min(fraction-design.points[j-1].fraction,design.points[j].fraction-fraction)*length
    design.points.splice(j,0,{fraction,height,transition:Math.floor(Math.min(room*.5,80))})
    rows();update()
  }
  rows();update()
}
