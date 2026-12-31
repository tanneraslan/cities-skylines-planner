// A street-level study of the supplied meshes, in lot coordinates.
// The proposed front edge is the reference, not a curb or a property survey.
const round=n=>Math.round(n*10)/10
const pct=fraction=>Math.round(100*fraction)
const idOf=lot=>lot.item.assetRef.assetId

// Slice the triangles horizontally at two levels, then look along local -Z
// from the street. Keep the nearest intersection for each frontage sample.
// A projecting roof, step or awning alone cannot stand in for a facade.
function profile(model,span,depth){
  const n=Math.min(1024,Math.ceil(span*4)),pitch=span/n
  const low=new Float32Array(n).fill(-Infinity),high=low.slice()
  let budget=2000000
  function slice(p,a,b,c,h,line){
    let x0,z0,x1,z1
    function edge(i,j){
      if((p[i+1]<h)===(p[j+1]<h))return
      const t=(h-p[i+1])/(p[j+1]-p[i+1])
      const x=p[i]+t*(p[j]-p[i]),z=p[i+2]+t*(p[j+2]-p[i+2])
      if(x0===undefined){x0=x;z0=z}
      else{x1=x;z1=z}
    }
    edge(a,b);edge(b,c);edge(c,a)
    if(x1===undefined||Math.abs(x1-x0)<1e-6)return
    const start=Math.max(0,Math.ceil((Math.min(x0,x1)+span/2)/pitch-.5))
    const end=Math.min(n,Math.ceil((Math.max(x0,x1)+span/2)/pitch-.5))
    for(let i=start;i<end;i++){
      if(--budget<0)return
      const x=(i+.5)*pitch-span/2
      line[i]=Math.max(line[i],z0+(z1-z0)*(x-x0)/(x1-x0))
    }
  }
  for(const {positions:p,indices} of model.parts){
    for(let j=0;j<indices.length;j+=3){
      const a=3*indices[j],b=3*indices[j+1],c=3*indices[j+2]
      const bottom=Math.min(p[a+1],p[b+1],p[c+1]),top=Math.max(p[a+1],p[b+1],p[c+1])
      if(bottom<1.25&&top>=1.25)slice(p,a,b,c,1.25,low)
      if(bottom<2.25&&top>=2.25)slice(p,a,b,c,2.25,high)
      if(budget<0)return null
    }
  }
  const offsets=[],wall=new Uint8Array(n)
  let covered=0,first=n,last=0
  for(let j=0;j<n;j++){
    if(!Number.isFinite(low[j])||!Number.isFinite(high[j]))continue
    first=Math.min(first,j)
    last=j+1
    const near=depth/2-Math.max(low[j],high[j]),far=depth/2-Math.min(low[j],high[j])
    offsets.push(far)
    if(near>=-2&&far<=2){wall[j]=1;covered++}
  }
  if(!offsets.length)return null
  offsets.sort((a,b)=>a-b)
  const mid=Math.floor(offsets.length/2)
  const median=(offsets[mid]+offsets[Math.floor((offsets.length-1)/2)])/2
  return {wall,pitch,covered:covered*pitch,setbackM:round(median),left:first*pitch,right:(n-last)*pitch}
}

// Report order runs from A to B. A row on the left has reversed local X.
function reversed(lots){
  if(lots.length<2||!lots[0].outline)return false
  const [a,b]=lots[0].outline
  const u=lots[0].center,v=lots[1].center
  return (b[0]-a[0])*(v[0]-u[0])+(b[1]-a[1])*(v[1]-u[1])<0
}

export function composeRow(lots,models,{spacingM=0,setback=0}={}){
  const result={score:null,wallPercent:null,largestGapM:null,maxHeightStepM:null,repeatedPairs:0,
    measured:0,total:lots.length,reasons:[],lots:[]}
  // A street with deliberately separated lots should not be graded against
  // a continuous downtown wall. Don't infer housing type from parcel size.
  const spaced=spacingM>0||lots.length>0&&lots.every(({facets:f})=>
    f?.rowUse==='residential'&&f.density==='low'&&f.housing!=='row')
  if(spaced)result.spacing={minimumLotGapM:spacingM,lotSetbackM:setback,fronts:[],betweenM:[]}
  // A moved lot keeps its original shuffle address. Neither that address nor
  // a slice in asset coordinates describes its wall along the street anymore.
  if(lots.some(l=>l.pose)){
    result.lots=lots.map((lot,i)=>{
      const model=Array.isArray(models)?models[i]:models.get(idOf(lot))
      return {lot:i+1,heightM:model?.info.heightM??null,setbackM:null,wallPercent:null}
    })
    result.reasons.push('Check the frontage and gaps in the preview after a move or rotation.')
    return result
  }
  const flip=reversed(lots),cache=new Map()
  let gap=0,widest=0,breakAt='',covered=0,length=0,firstRepeat,stepPair
  function addBreak(m,where){
    gap+=m
    if(gap>widest){widest=gap;breakAt=where}
  }
  for(const [i,lot] of lots.entries()){
    // A row can include two versions of the same asset, or a skipped instance.
    const {spanM,depthM}=lot,id=idOf(lot),model=Array.isArray(models)?models[i]:models.get(id)
    if(!cache.has(model))cache.set(model,model&&profile(model,spanM,depthM))
    const data=cache.get(model),heightM=model?.info.heightM??null
    const details={lot:i+1,heightM,setbackM:data?.setbackM??null,wallPercent:data?pct(data.covered/spanM):null}
    result.lots.push(details)
    if(spaced){
      // Measure the projection along the street, not a 3D collision distance.
      // The profile clips at lot edges, so do not report overhangs as clear.
      const {fronts,betweenM}=result.spacing
      const front=data&&!model.info.overhangM&&Number.isFinite(lot.offsetM)?{
        setbackM:round(setback+data.setbackM),
        startM:round(lot.offsetM+(flip?data.right:data.left)),
        endM:round(lot.offsetM+spanM-(flip?data.left:data.right))
      }:null
      fronts.push(front)
      if(i)betweenM.push(front&&fronts[i-1]?round(front.startM-fronts[i-1].endM):null)
    }
    if(i){
      const prior=lots[i-1],between=(lot.offsetM??0)-(prior.offsetM??0)-prior.spanM
      if(between>0){
        length+=between
        addBreak(between,'between lots '+i+' and '+(i+1))
      }
      const prevHeight=result.lots[i-1].heightM
      if(heightM!==null&&prevHeight!==null){
        const step=round(Math.abs(heightM-prevHeight))
        if(step>(result.maxHeightStepM??-1)){
          result.maxHeightStepM=step
          stepPair=i+' and '+(i+1)
        }
      }
      if(id===idOf(prior)){
        result.repeatedPairs++
        firstRepeat??=i+' and '+(i+1)
      }
    }
    if(!data||heightM===null)continue
    result.measured++
    covered+=data.covered
    length+=spanM
    const {wall,pitch}=data
    for(let k=0;k<wall.length;k++){
      if(wall[flip?wall.length-1-k:k])gap=0
      else addBreak(pitch,'at lot '+(i+1))
    }
  }
  const {measured,total,reasons,maxHeightStepM:step,repeatedPairs}=result
  if(spaced){
    const {fronts,betweenM}=result.spacing
    const measuredFronts=fronts.filter(Boolean).length
    if(measuredFronts!==total)reasons.push('Measured '+measuredFronts+' of '+total+' fronts. Missing or overhanging models leave gaps unknown.')
    const gaps=betweenM.filter(Number.isFinite)
    if(gaps.length){
      const min=Math.min(...gaps),i=betweenM.indexOf(min)
      reasons.push('Closest measured fronts · lots '+(i+1)+' and '+(i+2)+' · '+min+' m apart along the street.')
    }
    reasons.push('Setbacks include the distance from the selected street line to each lot. Verify side clearances in game.')
    return result
  }
  if(!total||measured!==total){
    reasons.push(total?'Street-level geometry available for '+measured+' of '+total+' lots. Check the remaining lots in game.':'Choose buildings to inspect the street wall.')
    return result
  }
  result.wallPercent=pct(covered/length)
  result.largestGapM=round(widest)
  if(total>1){
    // Local design preferences for a continuous downtown frontage. Full credit
    // for gaps up to 1 m and roof steps up to 4 m, zero at 8 m and 16 m.
    const ramp=(n,good,poor)=>Math.max(0,Math.min(1,(poor-n)/(poor-good)))
    result.score=Math.round(60*covered/length+15*ramp(widest,1,8)+
      15*ramp(step,4,16)+10*(1-repeatedPairs/(total-1)))
  }
  const deep=result.lots.find(l=>l.setbackM>2)
  if(deep)reasons.push('Lot '+deep.lot+' sits about '+deep.setbackM+' m back. Try a shallower setback or keep the forecourt.')
  if(widest>2)reasons.push('Check the '+result.largestGapM+' m break '+breakAt+' for a courtyard or an unintended gap.')
  if(step>4)reasons.push('Lots '+stepPair+' differ by '+step+' m in height. Try a transition or keep the taller accent.')
  if(firstRepeat)reasons.push('Lots '+firstRepeat+' repeat the same asset. Swap one for variety or keep the rhythm.')
  if(!reasons.length)reasons.push('Check the proposed entrance side and the sidewalk connection in game.')
  return result
}
