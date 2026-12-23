import {button as b,$} from './ui.mjs'

const input=(key,name,value,min,max)=>'<label>'+name+'<input type="number" step="any" required name="'+key+'" value="'+value+'" min="'+min+'" max="'+max+'"></label>'
export function auditForm(f){
  return '<details class="audit"><summary>Shoreline & bridge fit</summary><form id="auditForm">'+
    '<div class="row">'+input('width','Full width (m)',f.kind==='rail'?10:16,.2,400)+input('minRadius','Min radius (m)',0,0,10000)+'</div>'+
    '<div class="row">'+input('maxSpan','Max span (m)',0,0,10000)+input('straightTolerance','Bend limit (m)',.25,0,100)+'</div>'+
    '<small>Enter asset dimensions. Zero skips radius or span limits. Bend measures how far a wet bridge span strays from a straight line.</small>'+
    '<button class="outline">Check route edges</button></form><div id="auditResults"></div></details>'
}
const m=n=>Number.isFinite(n)?n.toLocaleString(undefined,{maximumFractionDigits:1})+' m':'unknown'
export function showAudit(a){
  const t=a.summary
  const el=$('#auditResults')
  el.innerHTML='<h3>Water exposure</h3><p>Center '+m(t.waterLength)+'<br>Left '+m(t.leftWaterLength)+' · Right '+m(t.rightWaterLength)+
    '<br>Edges only '+m(t.edgeOnlyLength)+'</p>'+
    (!t.coverageComplete?'<p class="notice">Incomplete water data. Measurements cover known samples only.</p>':'')+
    '<p>Wet spans '+t.spanCount+' · Longest '+m(t.longestSpan)+'<br>Minimum radius '+(t.minRadius==null?'no measured bend':m(t.minRadius))+'</p>'+
    a.issues.map((q,i)=>b('auditIssue-'+i,null,q.message,'notice')).join('')+
    (t.issueCount>a.issues.length?'<small>Showing '+a.issues.length+' of '+t.issueCount+' warnings.</small>':'')+
    a.spans.map((q,i)=>b('span-'+i,'scan',m(q.start)+' · '+m(q.length)+(q.complete?' · bend '+m(q.deviation):' · incomplete'),'outline')).join('')+
    '<small>Dashed lines show sampled edges. The straight chord connects the wet span ends. Check bank setbacks, piers and clearances in game.</small>'
  el.scrollIntoView({block:'nearest'})
}
