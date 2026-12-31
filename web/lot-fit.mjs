import {fitLots,quadPoint} from '/lot-fit.mjs'

// Local-only control state belongs to the open row, never a proposal payload.
export function mountFit(host,block,polygon,area,redraw,verify){
  block.fitBoundary=polygon
  const state=block.fitSettings??={open:false,fitted:true,maxDistortionPercent:12,overflowM:2,clearanceM:0}
  const panel=document.createElement('details')
  panel.className='lotFit'
  panel.innerHTML='<summary>Fit irregular lots</summary>'+
    '<div class="fit-pair"><button type="button" data-fit="original">Original</button>'+
    '<button type="button" data-fit="fitted">Fitted</button></div>'+
    '<small>'+ (area?'Use the selected area.':'Use the drawn strip. Choose an area for angled corners.')+' Gold marks the street edge.</small>'+
    '<div class="fit-limits"><label>Limit · %<input name="maxDistortionPercent" type="number" required min="0" max="25" step="1"></label>'+
    '<label>Fill gap · m<input name="overflowM" type="number" required min="0" max="4" step=".25"></label>'+
    '<label>Inset · m<input name="clearanceM" type="number" required min="0" max="4" step=".25"></label></div>'+
    '<small>Close small end gaps. Inset the sides and rear. Interior gaps stay open.</small>'+
    (verify?'<label><input type="checkbox" data-verify> Check Unsquare rounding · 0.1 m</label>':'')+
    '<div class="fit-report" aria-live="polite"></div>'+
    '<small>Shape study only. Check eaves, roads and access in game. Close to review the original row.</small>'
  const row=host.querySelector('.block-actions')
  const gallery=host.querySelector('.lot-gallery')
  if(gallery)gallery.after(panel)
  else row.after(panel)
  const save=host.querySelector('[data-block=save]')
  const report=panel.querySelector('.fit-report')
  const controls=[...panel.querySelectorAll('input[name]')]
  const check=panel.querySelector('[data-verify]')
  if(check)check.checked=!!state.verify
  let generation=0,timer
  for(const input of controls)input.value=state[input.name]
  async function refresh(){
    clearTimeout(timer)
    const token=++generation
    if(!panel.isConnected)return
    state.open=panel.open
    if(save)save.hidden=state.open
    block.fit=block.report.fit??null
    block.fitRevision=(block.fitRevision||0)+1
    for(const b of panel.querySelectorAll('[data-fit]'))
      b.setAttribute('aria-pressed',String((b.dataset.fit==='fitted')===state.fitted))
    for(const line of host.querySelectorAll('[data-fit-result]'))line.remove()
    if(panel.open){
      block.fit=null
      try{
        if(!controls.every(input=>input.checkValidity()))
          throw Error('Choose a limit of 0–25% and distances of 0–4 m in 0.25 m steps.')
        let fit
        if(state.verify&&verify){
          report.textContent='Checking lot cages in Unsquare…'
          redraw()
          const {maxDistortionPercent,clearanceM,overflowM}=state
          fit=await verify({polygon,maxDistortionPercent,clearanceM,overflowM,
            lots:block.report.lots.map(({outline,spanM,depthM})=>({outline,spanM,depthM}))})
          if(token!==generation||!panel.isConnected||!panel.open)return
          block.fitRevision++
        }else fit=fitLots(block.report.lots,{polygon,...state})
        if(state.fitted)block.fit=fit
        const blocked=fit.lots.flatMap((v,i)=>v.blocked?[i+1]:[])
        const changed=fit.lots.filter(v=>v.adjusted)
        const hints=fit.lots.filter(v=>v.fillLimitPercent)
        const largest=Math.max(0,...changed.map(v=>v.distortionPercent))
        report.textContent=(fit.unsquare?'Unsquare · ':'')+(changed.length?changed.length+' adjusted · up to '+largest+'%':'No lots adjusted')+
          (blocked.length?' · No fit for '+blocked.map(n=>'#'+n).join(', ')+'. Original shown. Try less depth or a shorter row.':
           state.fitted?(changed.length?' · Dashed line shows original lots in 2D.':''):' · Original lots shown.')+
          (hints.length?' Small gaps remain above your limit.':'')
        report.classList.toggle('warn',Boolean(blocked.length))
        for(const [i,v] of fit.lots.entries()){
          if(!v.adjusted&&!v.blocked&&!v.fillLimitPercent)continue
          const tag=document.createElement('small')
          tag.dataset.fitResult=''
          if(v.blocked)tag.className='block-warn'
          tag.textContent=v.blocked?'Original only · '+v.reason:
            (v.adjusted?'Fit · '+v.distortionPercent+'% change · '+(v.areaChangeM2>0?'+':'')+v.areaChangeM2+' m²':'')+
            (v.fillLimitPercent?(v.adjusted?' · ':'')+'Filling this gap needs '+v.fillLimitPercent+'%.':'')
          host.querySelector('[data-lot="'+i+'"] .lot-card-actions').after(tag)
        }
      }catch(error){
        if(token!==generation||!panel.isConnected)return
        report.classList.add('warn')
        report.textContent=error.message+' Showing the original.'
      }
    }
    redraw()
  }
  panel.open=state.open
  panel.ontoggle=refresh
  panel.oninput=e=>{
    if(e.target===check)state.verify=check.checked
    else state[e.target.name]=e.target.valueAsNumber
    state.fitted=true
    if(state.verify&&e.target!==check){
      generation++
      clearTimeout(timer)
      timer=setTimeout(refresh,280)
      return
    }
    refresh()
  }
  panel.onclick=e=>{
    const button=e.target.closest('[data-fit]')
    if(!button)return
    state.fitted=button.dataset.fit==='fitted'
    refresh()
  }
  refresh()
}

// Reuse the sampled roof silhouette, mapping runs of filled pixels so that a
// tapered rear wall follows the same coordinates as the orbitable model.
export function fittedRoof(ctx,outline,roof){
  const {mask,n}=roof
  const quad=(x,y)=>quadPoint(outline,x/n,y/n)
  if(!roof.runs){
    roof.runs=[]
    for(let y=0;y<n;y++){
      let x=0
      while(x<n){
        if(!mask[y*n+x]){x++;continue}
        const a=x
        while(x<n&&mask[y*n+x])x++
        roof.runs.push([a,x,y])
      }
    }
  }
  ctx.beginPath()
  for(const [a,b,y] of roof.runs){
    ctx.moveTo(...quad(a,y));ctx.lineTo(...quad(b,y))
    ctx.lineTo(...quad(b,y+1));ctx.lineTo(...quad(a,y+1))
    ctx.closePath()
  }
  ctx.fillStyle='rgba(31,64,72,.75)'
  ctx.fill()
}
