// Keep rounded geometry identical in automatic rows and the manual fit inspector.
export async function verifiedFit(fitRow,options){
  const fit=await fitRow(options)
  const retry=fit.lots.filter(l=>l.blocked&&l.unsquare?.status==='Valid')
  if(!retry.length)return fit
  // On an oblique line the 10 cm grid may round a corner ~7.1 cm outside.
  // Re-aim only rejected sites into the parcel, retaining pinned neighbors.
  const inset=await fitRow(options,{snapBufferM:.075})
  for(const [i,prior] of fit.lots.entries()){
    if(!retry.includes(prior))continue
    const next=inset.lots[i]
    if(next.blocked||next.unsquare?.status!=='Valid')continue
    fit.lots[i]={...next,roundedInward:true}
    fit.blockedCount--
    if(next.adjusted)fit.adjustedCount++
  }
  return fit
}
