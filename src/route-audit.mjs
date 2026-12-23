import {z} from 'zod'
import {inspectCorridor} from './geometry/corridor.mjs'

export const corridorOptions=z.object({
  halfWidth:z.number().min(.1).max(200).default(8),
  minRadius:z.number().min(0).max(10000).default(0),
  maxSpan:z.number().min(0).max(10000).default(0),
  straightTolerance:z.number().min(0).max(100).default(.25)
})
export function routeAudit(city,feature,input){
  if(!feature||!['road','rail'].includes(feature.kind)||!['draft','review','accepted'].includes(feature.status))
    throw Error('Select a current road or rail route.')
  const options=corridorOptions.parse(input)
  return {options,...inspectCorridor(city,feature,{...options,limit:50,sampleLimit:400})}
}
