export const $=s=>document.querySelector(s)
export const esc=v=>String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;')
export const icon=n=>'<img src="/icons/'+n+'.svg" alt="">'
export const button=(id,n,label,cls='',title=label)=>'<button type="button" data-action="'+esc(id)+'" class="'+cls+'" title="'+esc(title)+'" aria-label="'+esc(title)+'">'+(n?icon(n):'')+(label?'<span>'+esc(label)+'</span>':'')+'</button>'

export const zoomButtons=button('plus','plus','','','Zoom in')+button('minus','minus','','','Zoom out')+button('full','maximize','','','Fit map')
export function navigate(map,views,action){
  if(action==='plus'||action==='minus')map.zoom(action==='plus'?1.5:1/1.5)
  else if(action==='full'||action.startsWith('view-'))map.fit(views[Number(action.split('-')[1]||0)][1])
  else return false
  return true
}
