// Offline parcel atlas. No external scripts or map tiles.
import {readFileSync,writeFileSync} from 'node:fs'
import {extents} from '../src/spatial.mjs'
import {sources} from './parcel-land.mjs'

const [input,dest]=process.argv.slice(2)
const report=JSON.parse(readFileSync(input,'utf8'))
const names={philly:'Philadelphia',ward:'Milwaukee · Third Ward',milwaukee:'Milwaukee County'}
const title=key=>names[key]??key[0].toUpperCase()+key.slice(1)
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const pct=n=>Math.round(n*100)+'%'
const coords=points=>points.map(p=>p.map(x=>x.toFixed(2)).join(',')).join(' ')
const sites=[]
for(const [key,run] of Object.entries(report)){
  if(!Object.hasOwn(sources,key)||run.source!==sources[key][0])throw Error('Unknown parcel source')
  for(const s of run.sites){
    if(!s.map?.parcels||!s.flags||(s.trial&&!s.trial.flags))throw Error('Re-run the parcel benchmark with --maps to include split and merge diagnostics')
    sites.push({...s,key})
  }
}
sites.sort((a,b)=>(b.coverage-b.divisions)-(a.coverage-a.divisions))
function diagram(m,mode,id,flags){
  const [x,y,r,b]=extents(m.points)
  const view=[x-9,y-9,r-x+18,b-y+18].join(' ')
  const zone='<polygon points="'+coords(m.points)+'"/>'
  const line=(points,c,w)=>'<polyline fill="none" stroke="'+c+'" stroke-width="'+w+'" points="'+coords(points)+'"/>'
  const clip='site-'+id+'-'+mode
  const highlight=(panel,indices)=>new Set(mode===panel?indices:[])
  const split=highlight('land',flags.split),merged=highlight('plan',flags.merged)
  const flag=on=>on?' fill="#f29c77"':''
  const property=m.parcels.map((rings,i)=>'<path'+flag(split.has(i))+' fill-rule="evenodd" d="'+rings.map(r=>'M'+coords(r)+'Z').join('')+'"/>').join('')
  const plots=m.lots.map((l,i)=>'<polygon'+flag(merged.has(i))+' points="'+coords(l.poly)+'"/>').join('')
  const showLand=mode==='land',overlay=mode==='overlay'
  return '<svg viewBox="'+view+'" role="img" aria-label="'+({land:'Public parcel boundaries',plan:'Simulated full lots',overlay:'Real property lines over generated lots'})[mode]+'">'+
    '<defs><clipPath id="'+clip+'">'+zone+'</clipPath></defs><g fill="#ebe7dd">'+zone+'</g>'+
    m.roads.map(o=>line(o.line,'#fff',o.width)).join('')+'<g clip-path="url(#'+clip+')">'+
    (showLand||overlay?'<g fill="'+(overlay?'#ebbd83':'#b2c4d5')+'" stroke="#475f78" stroke-width=".45">'+property+'</g>':'')+
    (showLand?'':'<g fill="#69cbb5" fill-opacity="'+(overlay?'.8':'1')+'" stroke="'+(overlay?'#007865':'#fff')+'" stroke-width=".6">'+plots+'</g>')+
    (overlay?'<g fill="none" stroke="#39304f" stroke-width=".58" stroke-dasharray="2 1">'+property+'</g>':'')+
    (showLand?'':m.lots.map(l=>line(l.front,'#00534a',1.4)).join(''))+'</g></svg>'
}
function card(s,i,trial=false){
  const m=s.map
  const label=(mode,name,stat,footer)=>'<figure><figcaption>'+name+'<b>'+stat+'</b></figcaption>'+diagram(m,mode,i,s.flags)+'<footer>'+footer+'</footer></figure>'
  const area=n=>Math.round(n).toLocaleString('en-US')+' m²'
  return '<article '+(trial?'hidden ':'')+'data-mode="'+(trial?'trial':'standard')+'" data-city="'+esc(s.key)+'" data-fill="'+s.coverage+'" data-fit="'+s.divisions+'" data-split="'+s.splitParcels+'" data-merged="'+s.mergedLots+'">'+
    '<h2>'+esc(title(s.key))+' <small>'+esc(m.streets.slice(0,4).join(' / '))+'</small></h2><section>'+
    label('land','Recorded land',s.parcels+' parcels · '+s.splitParcels+' split',area(s.landM2)+' within study boundary')+
    label('plan',trial?'8 m trial':'Planner',s.lots+' lots · '+s.mergedLots+' merged',area(s.plannedM2)+(s.alignment==null?'':' · '+pct(s.alignment)+' street match on checked land'))+
    label('overlay','Boundary overlay',pct(s.divisions)+' lot fit',pct(s.coverage)+' covered · '+pct(s.outside)+' of plan outside parcels')+'</section></article>'
}
const cities=Object.keys(report).map(k=>'<option value="'+esc(k)+'">'+esc(title(k))+'</option>').join('')
const trials=sites.flatMap(s=>s.trial?[{...s.trial,key:s.key,map:{...s.map,lots:s.trial.plots}}]:[])
const links=Object.keys(report).map(k=>'<a href="'+esc(report[k].source)+'">'+esc(title(k))+'</a>').join(' · ')
writeFileSync(dest,`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Parcel atlas · Property lines and planned lots</title>
<style>
*{box-sizing:border-box}body{background:#f7f6f1;color:#192f39;font:15px/1.5 system-ui;margin:0 auto;padding:24px;max-width:1320px}
h1,h2{letter-spacing:-.04em;margin:6px 0 12px}h1{font-size:34px}h2{font-size:21px}
p{max-width:88ch}small,footer,span{font-weight:400;letter-spacing:0;color:#53686e;font-size:13px}
small{margin-left:12px}section{display:grid;grid-template-columns:repeat(3,1fr);gap:12px}
nav{position:sticky;top:0;background:#f7f6f1;padding:12px 0;border-bottom:1px solid #ccd4d3;display:flex;gap:10px;align-items:center;flex-wrap:wrap}
select{font:inherit;color:inherit;background:white;border:1px solid #bccac9;border-radius:8px;padding:6px}
article{margin:28px 0 48px;content-visibility:auto;contain-intrinsic-size:auto 430px}
figure{background:white;border-radius:12px;overflow:hidden;margin:0}
svg{display:block;width:100%;height:285px;background:#e0e5e3}
figcaption,footer{padding:10px 14px}figcaption{font-weight:600;display:flex;justify-content:space-between;gap:6px}b{color:#007865}
summary{cursor:pointer}a{color:#066c67}.key{display:inline-block;width:17px;border-top:3px solid #00534a;margin-right:4px;vertical-align:middle}
@media(max-width:800px){section{grid-template-columns:1fr}svg{height:225px}small{display:block;margin:0}}
</style>
<h1>How does the block divide?</h1>
<p>Compare property boundaries with the full plots the planner assigns, including their yards. The first results show where a full block can hide a poor match to individual lots.</p>
<p><i class="key" style="border-top:2px dashed #39304f"></i> Property line　<i class="key"></i> Planned front　<i class="key" style="border-top:10px solid #ebbd83"></i> Uncovered parcel land</p>
<p><i class="key" style="border-top:10px solid #f29c77"></i> Coral highlights recorded parcels split across several lots on the left and planned lots combining several parcels in the middle.</p>
<details><summary>How to read the atlas · Data sources</summary>
<p>A split or merge requires at least two shapes each lying at least two thirds inside the same counterpart, with at least 8 m² of overlap each. This flags likely mismatches within the study boundary.</p>
<p>Coverage measures parcel land inside planned lots. Lot fit measures how closely individual land units match. Each parcel and each planned lot is compared with its best counterpart using intersection over union, weighted by land area across both sets. Two equal parcels combined into one full lot score 100% for coverage and 50% for fit.</p>
<p>Street match compares recorded and planned street names where available on overlapping land. It cannot verify entrances. The court samples include cropped pieces of lots and neighboring streets. Road widths are assumed. Tax parcels can differ from legal boundaries or buildable sites. These sketches are for simulation.</p>
<p>The 8 m trial uses only one-cell-wide plots and splits long street fronts into batches of up to 12 plots. It is available for the three samples whose test collections include these narrower lots. It does not change the live planner.</p>
<p>Public parcel layers · ${links}</p>
<p>Streets © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a> · ODbL</p></details>
<nav><select id="city" aria-label="City">${'<option value="">All areas</option>'+cities}</select>
<select id="sort" aria-label="Sort sites"><option value="gap">Full blocks with mismatched divisions</option><option value="merged">Most lots merging parcels</option><option value="split">Most parcels split</option><option value="weak">Lowest lot fit</option><option value="best">Highest lot fit</option><option value="low">Least coverage</option></select>
<label><input type="checkbox" id="trial"> 8 m trial</label>
<span id="count"></span></nav>
<main>${sites.map((s,i)=>card(s,i)).join('')}${trials.map((s,i)=>card(s,i+sites.length,true)).join('')}</main>
<script>
const city=document.querySelector('#city'),order=document.querySelector('#sort'),main=document.querySelector('main')
const cards=[...main.children]
const trial=document.querySelector('#trial')
function update(){
 const available=el=>!city.value||city.value===el.dataset.city
 trial.disabled=!cards.some(el=>available(el)&&el.dataset.mode==='trial')
 if(trial.disabled)trial.checked=false
 const mode=trial.checked?'trial':'standard'
 const score=({dataset:d})=>({gap:d.fill-d.fit,merged:+d.merged,split:+d.split,weak:-d.fit,best:+d.fit,low:-d.fill})[order.value]
 const visible=cards.filter(el=>available(el)&&el.dataset.mode===mode).sort((a,b)=>score(b)-score(a))
 for(const item of visible)item.hidden=false
 main.replaceChildren(...visible)
 const avg=k=>Math.round(100*visible.reduce((n,el)=>n+Number(el.dataset[k]),0)/visible.length)+'%'
 document.querySelector('#count').textContent=visible.length+' sites · '+avg('fill')+' covered · '+avg('fit')+' lot fit'
}
city.onchange=order.onchange=trial.onchange=()=>{update();window.scrollTo(0,0)}
update()
</script></html>`)
