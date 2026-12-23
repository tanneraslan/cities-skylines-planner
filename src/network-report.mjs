import {inspectTopology} from './geometry/topology.mjs'
import {inspectCrossings} from './crossings.mjs'
import {previewGroup} from './plan.mjs'

// The same effective routes must drive endpoint checks and interior crossings.
// This module never opens a workspace or writes to history.
export function networkReport(city,features,{includeGroup=false,...options}={}){
  let scenario
  if(includeGroup){
    const focus=features.find(f=>f.id===options.focusId)
    if(!focus?.group||focus.status!=='review'||!['road','rail'].includes(focus.kind))
      throw Error('Choose a pending road or railway in a complete review set.')
    features=previewGroup(city,features,focus)
    scenario={id:focus.group.id,members:focus.group.members,scope:'group'}
  }
  const result=inspectTopology(city,features,options)
  if(options.focusId)result.intersections=inspectCrossings(city,features,options)
  if(scenario)result.scenario=scenario
  return result
}
