import {z} from 'zod'
import {readFileSync,existsSync} from 'node:fs'
import {join} from 'node:path'
import {dataRoot} from './base.mjs'
export const reviewFile=join(dataRoot,'asset-reviews.json')
const text=z.string().trim().min(1).max(500)
const tags=z.array(text).max(12)
export const reviews=z.array(z.object({
  packageId:z.string().regex(/^pdx_mods:\d{1,16}$/),version:text,assetId:text.optional(),
  scope:z.enum(['package-cover','asset-preview','in-game']),sha256:z.string().regex(/^[a-f0-9]{64}$/),
  reviewer:text,reviewedAt:z.iso.datetime(),method:z.literal('cs2-asset-review/1'),
  visible:tags.min(1),uses:tags,style:tags,era:text.nullable(),access:tags,
  uncertainty:tags,confidence:z.enum(['low','moderate','high']),correction:text.optional()
}).strict().superRefine((r,c)=>{
  if(r.scope==='package-cover'?r.assetId!=null:!r.assetId?.startsWith(r.packageId+':'))
    c.addIssue({code:'custom',message:'Only asset-specific evidence may link to a member of that package.'})
})).max(25000)
export function readReviews(){
  return existsSync(reviewFile)?reviews.parse(JSON.parse(readFileSync(reviewFile,'utf8').replace(/^\uFEFF/,''))):[]
}
export function attachEvidence(pkg,list){
  const applicable=list.filter(r=>r.packageId===pkg.id&&r.version===String(pkg.version))
    .sort((a,b)=>b.reviewedAt.localeCompare(a.reviewedAt))
  return {...pkg,coverReview:applicable.find(r=>!r.assetId),assets:pkg.assets?.map(a=>({...a,visualReview:applicable.find(r=>r.assetId===a.id)}))}
}
