import {z} from 'zod'
import {loadCity,file} from './base.mjs'
import {inspectRegion} from './region.mjs'
import {getView} from './agent-view.mjs'

export const surveyOptions=z.object({
  id:z.string().min(1).max(128).optional(),
  bbox:z.tuple([z.number(),z.number(),z.number(),z.number()]).optional(),
  sharedView:z.boolean().default(false),
  step:z.number().min(.25).max(512).default(8),
  flatGrade:z.number().min(0).max(100).default(3),
  reach:z.number().min(0).max(5000).default(250),
  limit:z.number().int().min(0).max(50).default(8)
})
export function survey(m,p,input){
  const {id,bbox,sharedView,...options}=surveyOptions.parse(input)
  if([id,bbox,sharedView].filter(Boolean).length!==1)throw Error('Choose one area id, bbox or sharedView.')
  const source=sharedView?getView(m,p):null
  if(sharedView&&!source)throw Error('Use Agent view to share a map first.')
  let region=id?p.features.find(f=>f.id===id):bbox
  if(sharedView){
    const {minX,minZ,maxX,maxZ}=m.bounds,[l,t,r,b]=source.bbox
    region=[Math.max(minX,l),Math.max(-maxZ,t),Math.min(maxX,r),Math.min(-minZ,b)]
  }
  const member=key=>m[key]?JSON.parse(file(m,key)):null
  const city={...loadCity(m),places:member('places'),zoning:member('zoning'),utilities:member('utilities')}
  const result=inspectRegion(city,region,options)
  if(source?.stale||id&&region.snapshot!==m.id)
    result.warnings.unshift('Using current save data inside a boundary from an earlier view or snapshot.')
  return {snapshot:m.id,revision:p.revision,id,viewId:source?.id,...result}
}
