// Offline comparison of two --maps runs on the same cached OSM data.
import {readFileSync,writeFileSync} from 'node:fs'
import {extents} from '../src/spatial.mjs'

const [before,after,dest]=process.argv.slice(2)
const read=file=>JSON.parse(readFileSync(file,'utf8'))
const baseline=read(before),current=read(after)
const names={philly:'Philadelphia',ward:'Milwaukee · Third Ward',milwaukee:'Milwaukee · West Side'}
const title=key=>names[key]??key[0].toUpperCase()+key.slice(1)
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const pct=n=>Math.round(n*100)+'%'
function diagram(m,lots,color){
  const [x,y,r,b]=extents(m.points)
  const area=[x-14,y-14,r-x+28,b-y+28].join(' ')
  const coords=points=>points.map(p=>p.map(x=>x.toFixed(2)).join(',')).join(' ')
  const shape=(points,c)=>'<polygon fill="'+c+'" stroke="#fff" stroke-width=".6" points="'+coords(points)+'"/>'
  const line=(points,c,w)=>'<polyline fill="none" stroke="'+c+'" stroke-width="'+w+'" points="'+coords(points)+'"/>'
  return '<svg viewBox="'+area+'" role="img" aria-label="'+(lots?'Generated parcels with dark street edges':'Mapped buildings')+'">'+
    shape(m.points,'#eae5d8')+m.roads.map(o=>line(o.line,'white',o.width)).join('')+
    (lots?lots.map(l=>shape(l.poly,color)+line(l.front,'#172f39',1.8)).join(''):m.buildings.map(p=>shape(p,'#526578')).join(''))+'</svg>'
}
const sites=[]
for(const [key,run] of Object.entries(current)){
  const prev=baseline[key]
  if(prev?.date!==run.date||prev.sites.length!==run.sites.length)throw Error('Different extracts for '+key)
  for(const site of run.sites){
    const old=prev.sites.find(s=>s.id===site.id),m=site.map
    if(!old?.map||!m||JSON.stringify(old.map.points)!==JSON.stringify(m.points))throw Error('Use matching --maps runs')
    sites.push({key,site,old,delta:site.overlap-old.overlap})
  }
}
sites.sort((a,b)=>b.delta-a.delta)
function panel(label,svg,fill,score){
  return '<figure><figcaption>'+label+' <span>'+pct(fill)+' filled</span></figcaption>'+svg+
    '<footer>'+score+'</footer></figure>'
}
const cards=sites.map(({key,site,old,delta})=>{
  const m=site.map
  const stats=s=>s.generated+' lots · '+pct(s.alignment)+' street match · '+pct(s.overlap)+' overlap'
  return '<article data-city="'+esc(key)+'" data-change="'+Math.sign(Math.round(delta*1000))+'">'+
    '<h2>'+esc(title(key))+' <small>'+esc(m.streets.slice(0,4).join(' / '))+'</small></h2><section>'+
    panel('Mapped buildings',diagram(m),site.actual,site.observed+' footprints · '+site.addresses+' with matching street')+
    panel('Previous planner',diagram(m,old.map.lots,'#c68b5c'),old.fill,stats(old))+
    panel('Revised planner',diagram(m,m.lots,'#279b8a'),site.fill,stats(site))+'</section></article>'
}).join('')
const cities=Object.keys(current).map(k=>'<option value="'+esc(k)+'">'+esc(title(k))+'</option>').join('')
writeFileSync(dest,`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Street atlas · Parcel comparisons</title>
<style>
body{background:#f7f6f1;color:#192f39;font:15px/1.5 system-ui;margin:0 auto;padding:24px;max-width:1240px}
h1,h2{letter-spacing:-.04em;margin:6px 0 12px}h1{font-size:34px}h2{font-size:21px}
p{max-width:80ch}small,footer,span{font-weight:400;letter-spacing:0;color:#53686e;font-size:13px}
small{margin-left:12px}section{display:grid;grid-template-columns:repeat(3,1fr);gap:12px}
nav{position:sticky;top:0;background:#f7f6f1;padding:12px 0;border-bottom:1px solid #ccd4d3;display:flex;gap:10px;align-items:center;flex-wrap:wrap}
select{font:inherit;color:inherit;background:white;border:1px solid #bccac9;border-radius:8px;padding:6px}
article{margin:28px 0 48px}figure{background:white;border-radius:12px;overflow:hidden;margin:0}
svg{display:block;width:100%;height:260px;background:#dce3e2}
figcaption,footer{padding:10px 14px}figcaption{font-weight:600}figcaption span{float:right}
a{color:#066c67} @media(max-width:780px){section{grid-template-columns:1fr}svg{height:210px}small{display:block;margin:0}}
</style>
<h1>Which street gets the houses?</h1>
<p>Compare the same street grid with real building footprints and two simulated layouts. Dark edges face the street. Beige shows land inside the study boundary. White strips use assumed road widths.</p>
<details><summary>How to read these scores</summary><p>Fill counts occupied 8 m intervals along the street. Street match compares how that occupied length is distributed across streets. Overlap measures the share of occupied intervals the maps have in common out of their combined set. Court scores compare the two sides of the approach. Street addresses or proximity stand in for entrances. A generated lot includes the yard, so expect differences from a roof outline. Scores are approximate.</p></details>
<p>Map data © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a> · ODbL</p>
<nav><select id="city" aria-label="City"><option value="">All cities</option>${cities}</select>
<select id="change" aria-label="Overlap change"><option value="">All results</option><option value="1">Improved overlap</option><option value="-1">Reduced overlap</option><option value="0">Similar overlap</option></select>
<span id="count"></span></nav>
<main>${cards}</main>
<script>
const city=document.querySelector('#city'),change=document.querySelector('#change')
function update(){
 let visible=0
 for(const item of document.querySelectorAll('article')){
   item.hidden=!!(city.value&&city.value!==item.dataset.city||change.value&&change.value!==item.dataset.change)
   if(!item.hidden)visible++
 }
 document.querySelector('#count').textContent=visible+' sites'
}
city.onchange=change.onchange=()=>{update();window.scrollTo(0,0)}
update()
</script></html>`)
