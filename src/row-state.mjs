// Keep permanent locks distinct from the temporary hold on unselected lots.
// Use only catalog identities here. Labels and inferred traits can change.
export function rowShuffle(lots,{variant=0,selectedOnly=false,snapshot,revision}={}){
  const previous=lots.map(lot=>({
    assetId:lot.assetId,offsetM:lot.offsetM,version:lot.version??lot.item?.assetRef.version
  }))
  const pinned=[],locks=[],selectedOffsets=[]
  for(const [i,lot] of lots.entries()){
    if(lot.pinned)pinned.push(lot.pose?{...previous[i],pose:lot.pose}:previous[i])
    else if(lot.selected)selectedOffsets.push(lot.offsetM)
    if(lot.lockedFields?.length)locks.push({...previous[i],fields:[...lot.lockedFields]})
  }
  return {snapshot,revision,variant:(variant+1)%10000,previous,pinned,locks,
    ...(selectedOnly?{selectedOffsets}:{})}
}
