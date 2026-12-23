// In-memory protocol model. Never imported by the planner. Authentication,
// persistence, transport and approval UI are deliberately outside this module.
import { createHash } from 'node:crypto'
import { z } from 'zod'

const id=z.uuidv4().regex(/^[0-9a-f-]+$/)
const counter=z.number().int().nonnegative()
const point=z.tuple([z.number(),z.number()])
const label=n=>z.string().trim().min(1).max(n).regex(/^[^\u0000-\u001f\u007f]+$/)
const service=z.enum(['landmark','health','fire','police','education','transit','park','utilities','cargo','administration','parking','mail','deathcare','connection'])
const transport=z.strictObject({
  type:z.enum(['bus','tram','metro','train','ferry','ship','air','freight','other']),
  code:label(10),color:z.string().regex(/^#[0-9a-fA-F]{6}$/),cargo:z.boolean(),
  stops:z.array(z.strictObject({index:counter,name:label(100)})).min(2).max(500)
})
const drawing=z.strictObject({
  kind:z.enum(['sketch','pin','area','road','rail','transit']),name:label(120),
  mode:z.enum(['ground','bridge','tunnel']),points:z.array(point).min(1).max(3000),
  cubics:z.array(z.tuple([point,point,point,point])).min(1).max(350).optional(),
  transport:transport.optional(),service:service.optional()
})
const envelope={v:z.literal(1),projectId:id,frameId:id,grantId:id,opId:id,featureId:id,base:counter}
const operation=z.discriminatedUnion('action',[
  z.strictObject({...envelope,action:z.literal('put'),drawing}),
  z.strictObject({...envelope,action:z.literal('delete')}),
  z.strictObject({...envelope,action:z.literal('resolve'),conflictId:id,choice:z.enum(['keep','apply'])})
])
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
function requireThat(condition,code) { if(!condition) throw Error(code) }

function validate(value,[left,top,right,bottom]) {
  const {kind,points,cubics,service,transport}=value
  const line=kind==='road'||kind==='rail'
  requireThat(line===!!cubics && (kind==='transit')===!!transport && (!service||kind==='pin'),'invalid-details')
  const min=kind==='pin'?1:kind==='area'?3:2
  requireThat(kind==='pin'?points.length===1:new Set(points.map(p=>p.join(','))).size>=min,'invalid-points')
  if (transport) requireThat(transport.stops.every(({index},i,list)=>index<points.length && (!i||index>list[i-1].index)),'invalid-stops')
  if (cubics) requireThat(cubics.every(([a],i)=>!i||Math.hypot(a[0]-cubics[i-1][3][0],a[1]-cubics[i-1][3][1])<=.001),'route-gap')
  for(const [x,y] of [...points,...(cubics?.flat()??[])])
    requireThat(x>=left && x<=right && y>=top && y<=bottom,'outside-frame')
  return value
}

// Caller must separately ask the player to select and approve this projection.
export function projectDrawing(feature,bounds) {
  requireThat(feature.status==='accepted','approval-required')
  const {kind,name,points,mode,cubics,service,transport:t}=feature
  return validate(drawing.parse({kind,name,mode,points,...(cubics?{cubics}:{}),...(service?{service}:{}),
    ...(t?{transport:{type:t.type,code:t.code,color:t.color,cargo:t.cargo,
      stops:t.stops.map(({index,name})=>({index,name}))}}:{})
  }),bounds)
}

// The trusted harness owns project state and the subject-to-grant map.
export function createProject({projectId,frameId,bounds}) {
  const [l,t,r,b]=z.tuple([z.number(),z.number(),z.number(),z.number()]).parse(bounds)
  requireThat(l<r && t<b,'invalid-bounds')
  return {projectId:id.parse(projectId),frameId:id.parse(frameId),bounds:[l,t,r,b],sequence:0,
    members:new Map(),heads:new Map(),conflicts:new Map(),receipts:new Map()}
}

export function commit(project,subject,input) {
  const member=project.members.get(subject)
  requireThat(['owner','editor'].includes(member?.role),'access-denied')
  const op=operation.parse(input)
  requireThat(op.projectId===project.projectId && op.grantId===member.grantId,'access-denied')
  requireThat(op.frameId===project.frameId,'frame-changed')
  if(op.drawing) validate(op.drawing,project.bounds)
  const fingerprint=digest(op), prior=project.receipts.get(op.opId)
  if(prior) {
    requireThat(prior.subject===subject && prior.fingerprint===fingerprint,'operation-id-reused')
    return {...prior.reply}
  }
  const head=project.heads.get(op.featureId), current=head?.version??0
  requireThat(op.base<=current,'future-version')
  const incoming=op.drawing??null
  let value=incoming, outcome='applied', conflict
  if(op.action==='resolve') {
    conflict=project.conflicts.get(op.conflictId)
    requireThat(conflict?.featureId===op.featureId && current===op.base,'refresh-conflict')
    value=op.choice==='keep'?head.value:conflict.proposed
    requireThat(head.value!==null || value===null,'use-new-feature-id')
    outcome='resolved'
  } else {
    requireThat(op.action!=='delete'||head,'unknown-feature')
    if(head && digest(head.value)===digest(incoming)) outcome='identical'
    else if(current!==op.base || head?.value===null) outcome='conflict'
  }
  const changed=outcome==='applied'||(outcome==='resolved' && digest(value)!==digest(head.value))
  if (outcome!=='identical') project.sequence++
  if (changed) project.heads.set(op.featureId,{version:current+1,value,sequence:project.sequence})
  if (outcome==='conflict') project.conflicts.set(op.opId,{
    featureId:op.featureId,base:op.base,observed:current,proposed:incoming,sequence:project.sequence
  })
  if (conflict) project.conflicts.delete(op.conflictId)
  const reply={outcome,version:current+Number(changed),sequence:project.sequence,
    ...(outcome==='conflict'?{conflictId:op.opId}:{})}
  project.receipts.set(op.opId,{subject,fingerprint,reply})
  return {...reply}
}
