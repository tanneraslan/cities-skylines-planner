import {worldGuide} from '/world-guide.mjs'
import {createSession} from '/session.mjs'
import {colors,guideLayers,filterScene} from '/scene.mjs'
import {extents,featureBounds,sample} from '/spatial.mjs'
import {api,saveJson} from './host.mjs'
import {makeMap} from './map.mjs'
import {pointer,wheelZoom} from './canvas.mjs'
import {$,button,navigate,zoomButtons} from './controls.mjs'
import {exportOverlay} from './overlay.mjs'

const session=createSession(api,{guide:true}),canvas=$('#map')
const layers={roads:true,rails:true,names:true,water:true,relief:true}
const state={guide:true,layers,opacity:1}
const map=makeMap(canvas,state)
const visible=()=>filterScene(state.plan,layers,layers.names)
let drag,connected=false
function notice(message){
  $('#notice').textContent=message
  $('#notice').hidden=!message
}
function fitVisible(){
  const points=visible().features.flatMap(f=>{
    const [x,y,r,t]=featureBounds(f)
    return [[x,y],[r,t]]
  })
  if(points.length)map.fit(extents(points))
}
function refresh(){
  if(!state.plan)return
  const {features}=visible(),total=state.plan.features.length
  $('#total').textContent=features.length+' of '+total+' drawings visible'
  $('#find').replaceChildren(new Option('Choose a drawing',''))
  features.forEach((f,i)=>$('#find').add(new Option(f.name||guideLayers[f.kind]+' '+(i+1),String(i))))
  $('#find').disabled=$('#fit').disabled=!features.length
  $('#image').disabled=$('#world').disabled=$('#vector').disabled=!connected||!features.length
  const earlier=features.filter(f=>f.older).length
  $('#revision').textContent='Read only · Revision '+state.plan.revision+(earlier?' · '+earlier+' from earlier saves':'')
  notice(!connected?'Connection lost. Showing the last loaded guide.':!total?'Accept a drawing in the planner to see it here.':!features.length?'Turn on a plan layer to show drawings.':'')
  map.redraw()
}
function legend(){
  const box=$('#filters')
  box.replaceChildren()
  for(const [kind,name] of Object.entries(guideLayers)){
    const count=state.plan.features.filter(f=>f.kind===kind).length
    const label=document.createElement('label'),input=document.createElement('input')
    const swatch=document.createElement('i'),number=document.createElement('small')
    label.className='check'
    input.type='checkbox';input.checked=layers[kind]!==false;input.disabled=!count;input.id='show-'+kind
    input.onchange=()=>{layers[kind]=input.checked;refresh()}
    swatch.style.backgroundColor=colors[kind]
    number.textContent=count
    label.append(input,swatch,name,number);box.append(label)
  }
}
async function poll(){
  try{
    const status=state.city&&await session.status()
    const reload=!status||status.snapshot!==state.city.id
    const changed=reload||status.revision!==state.plan.revision
    if(reload){
      const next=await session.open()
      const reset=state.city?.cityName!==next.city.cityName||JSON.stringify(state.city?.bounds)!==JSON.stringify(next.city.bounds)
      Object.assign(state,next)
      map.init()
      if(reset)map.fit(state.views[1][1],1.1)
      $('#city').textContent=state.city.cityName
      document.title=state.city.cityName+' · Construction guide'
      $('#views').innerHTML=state.views.map(([label],i)=>button('view-'+i,'scan',label,'line')).join('')
    }else if(changed)state.plan=await session.drawings(state.city)
    if(changed||!connected){
      connected=true
      $('#sync').textContent='Connected';$('#sync').classList.remove('warn')
      legend();refresh()
    }
  }catch(error){
    connected=false
    $('#sync').textContent='Reconnecting';$('#sync').classList.add('warn')
    if(state.plan)refresh()
    else notice(error.message)
  }finally{setTimeout(poll,2400)}
}

$('#toggle').onclick=()=>document.body.classList.toggle('fold')
$('#zoom').innerHTML=zoomButtons
document.addEventListener('click',event=>{
  const action=event.target.closest('[data-action]')?.dataset.action
  if(action&&state.city)navigate(map,state.views,action)
})
$('#fit').onclick=fitVisible
$('#find').onchange=e=>{
  if(e.target.value==='')return
  map.fit(featureBounds(visible().features[Number(e.target.value)]),1.6)
  e.target.value=''
}
$('#opacity').oninput=e=>{
  state.opacity=Number(e.target.value)
  $('#percent').textContent=Math.round(state.opacity*100)+'%'
  map.redraw()
}
for(const key of ['roads','rails','contours','names'])$('#'+key).onchange=e=>{
  layers[key]=e.target.checked
  if(key==='contours')map.relief()
  refresh()
}
$('#image').onclick=()=>exportOverlay(visible()).catch(e=>notice(e.message))
$('#world').onclick=()=>{
  try{saveJson('city-world-guide.json',worldGuide(state.city,visible()))}
  catch(error){notice(error.message)}
}
$('#vector').onclick=()=>saveJson('city-guide.json',visible())
wheelZoom(canvas,map)
canvas.onpointerdown=e=>{
  if(drag)return
  canvas.setPointerCapture(e.pointerId)
  drag={id:e.pointerId,point:pointer(canvas,e)}
}
canvas.onlostpointercapture=e=>{if(drag?.id===e.pointerId)drag=null}
canvas.onpointermove=e=>{
  if(!state.city)return
  const p=pointer(canvas,e)
  if(drag?.id===e.pointerId){map.pan(p[0]-drag.point[0],p[1]-drag.point[1]);drag.point=p}
  const [x,y]=map.world(p),ground=sample(state.city,'terrain',x,y)
  $('#coordinates').textContent=ground==null?'Outside city':'X '+Math.round(x)+'  Z '+Math.round(-y)+' · '+ground.toFixed(1)+' m'
}
if(innerWidth<721)document.body.classList.add('fold')
poll()
