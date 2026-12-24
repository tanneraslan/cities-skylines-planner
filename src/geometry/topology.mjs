// A derived graph for review. All structure and new split controls live here.
// Saved node IDs outrank spatial proximity, including at offset intersections.
import { cubicOf, extents, sample } from '../spatial.mjs'
import { checkChain, copyCurve, distance, subdivide, measureChain } from './curves.mjs'
import { compileProfile } from './profile.mjs'
import { nearestOnChain } from './snapping.mjs'

const WELD = 0.01
const labels = ['start', 'end']
const messages = {
  height: 'Elevation mismatch. Check the designed rail or road height at the junction.',
  open: 'No nearby connection. Check whether this is a deliberate stub.',
  gap: 'Nearby compatible alignment. Review the gap before connecting.',
  unconfirmed: 'Endpoint touches a curve. Confirm a tee with an explicit snap.',
  stale: 'The stored snap no longer matches the target or map snapshot.',
  level: 'The local deck level differs or cannot be verified.',
  ambiguous: 'Several distinct junctions coincide here. Choose a specific target.',
  'stub-contact': 'Intentional stub touches another alignment. Inspect the junction.',
  incompatible: 'A road and a rail alignment cannot share a junction.'
}

// Scalar de Casteljau with the same parameter as the horizontal split.
function splitHeight([a, b, c, d], t) {
  const mix = (x, y) => x + t * (y - x)
  const ab = mix(a, b), bc = mix(b, c), cd = mix(c, d)
  const l = mix(ab, bc), r = mix(bc, cd), h = mix(l, r)
  return [[a, ab, l, h], [h, r, cd, d]]
}
function levelAt(city, route, hit) {
  if (route.feature) return route.feature.mode ?? 'ground'
  const height = splitHeight(route.heights, hit.t)[0][3]
  const ground = city.terrain && city.heights && city.bounds ? sample(city, 'terrain', ...hit.point) : null
  if (!Number.isFinite(ground)) return null
  return height > ground + 4 ? 'bridge' : height < ground - 4 ? 'tunnel' : 'ground'
}
function localHeight(city,route,hit) {
  if (route.heights) return splitHeight(route.heights,hit.t)[0][3]
  if (route.profile) {
    const station = route.starts[hit.index] + measureChain([subdivide(route.cubics[hit.index],hit.t)[0]])
    return route.profile.at(Math.min(station,route.length)).height
  }
  return route.feature.mode==='ground'&&city.heights ? sample(city,'terrain',...hit.point) : null
}
function mismatch(city, job, host, hit) {
  if (job.route.profile||host.profile) {
    const h=job.node.height??(job.route.feature.mode==='ground'&&city.heights?sample(city,'terrain',...job.point):null)
    const target=localHeight(city,host,hit)
    if (h!=null&&target!=null) return Math.abs(h-target)>.25?'height':null
    return 'level'
  }
  return (job.route.feature.mode??'ground')===levelAt(city,host,hit)?null:'level'
}

function node(id, kind, point, status, height = null, savedId) {
  return { id, kind, point: point.slice(), status, height, savedId, degree: 0, parent: null }
}
function root(n) {
  while (n.parent) {
    if (n.parent.parent) n.parent = n.parent.parent
    n = n.parent
  }
  return n
}
function join(a, b) {
  a = root(a)
  b = root(b)
  if (a === b) return true
  // Never collapse two saved nodes or use a plan endpoint to weld two decks.
  if (a.status !== 'planned' && b.status !== 'planned') return false
  if (a.status !== 'planned') b.parent = a
  else a.parent = b
  return true
}

function routesFor(city, features, kind, focusId) {
  const routes = new Map(), saved = new Map()
  const focus = focusId == null ? null : features.find(f => f.id === focusId)
  if (focusId != null && (!focus || !['draft', 'review', 'accepted'].includes(focus.status) ||
      !['road', 'rail'].includes(focus.kind) || (kind && focus.kind !== kind)))
    throw new Error('Choose a current road or rail feature matching the requested kind.')
  for (const [index, s] of city.network.entries()) {
    const k = s.kind === 'rails' ? 'rail' : s.kind === 'roads' ? 'road' : null
    if (!k || (kind && kind !== k)) continue
    const id = 'base-' + index, curve = cubicOf(s), heights = [1, 4, 7, 10].map(i => s.pts[i])
    const ends = [0, 3].map((i, j) => {
      const ref = s.nodes?.[j], p = curve[i], h = heights[i]
      // Demo fixtures can lack entity references. Require identical XYZ then.
      const key = ref == null ? 'xyz:' + k + ':' + [p[0], p[1], h] : 'saved:' + k + ':' + ref
      if (!saved.has(key)) saved.set(key, node(key, k, p, 'saved', h, ref))
      return saved.get(key)
    })
    routes.set(id, { id, kind: k, cubics: [curve], heights, ends, cuts: [], box: extents(curve) })
  }
  for (const f of features) {
    if (f.status !== 'accepted' && f !== focus) continue
    if (focus?.status === 'review' && f.id === focus.sourceId) continue
    if (!['road', 'rail'].includes(f.kind) || (kind && f.kind !== kind)) continue
    if (!f.id || routes.has(f.id)) throw new Error('Topology needs unique route IDs.')
    checkChain(f.cubics)
    if (!f.cubics.length) throw new Error('A plan alignment needs at least one cubic.')
    const ends = [f.cubics[0][0], f.cubics.at(-1)[3]].map((p, j) =>
      node('plan:' + f.id + ':' + j, f.kind, p, 'planned'))
    const route={ id: f.id, kind: f.kind, cubics: f.cubics, feature: f, ends, cuts: [], box: extents(f.cubics.flat()) }
    if (f.design) {
      route.starts=[]
      route.length=0
      for (const c of f.cubics) {
        route.starts.push(route.length)
        route.length+=measureChain([c])
      }
      route.profile=compileProfile(route.length,f.design)
      ends[0].height=route.profile.at(0).height
      ends[1].height=route.profile.at(route.length).height
    }
    routes.set(f.id,route)
  }
  return routes
}

function applySnap(city, routes, job) {
  const { route, point, snap } = job
  const host = routes.get(snap.id)
  job.targetId = snap.id
  if (!host || host === route || (snap.point && distance(snap.point, point) > WELD) ||
      (!host.feature && route.feature.snapshot != null && route.feature.snapshot !== city.id)) return 'stale'
  if (host.kind !== route.kind) return 'incompatible'
  const hit = nearestOnChain(host.cubics, point)
  job.distance = hit.distance
  if (hit.distance > WELD || ('endpoint' in snap && snap.endpoint !== hit.endpoint)) return 'stale'
  const failure=mismatch(city,job,host,hit)
  if(failure)return failure
  if (hit.endpoint) return join(job.node, host.ends[labels.indexOf(hit.endpoint)]) ? 'joined' : 'ambiguous'

  // Several spurs can use the same split. A knot belongs to the next curve at t=0.
  let cut = host.cuts.find(c => c.index === hit.index && Math.abs(c.t - hit.t) < 1e-9)
  const height = host.heights||host.profile ? localHeight(city,host,hit) : null
  const n = cut?.node ?? node('tee:' + host.id + ':' + host.cuts.length, host.kind, hit.point, 'tee', height)
  if (!join(job.node, n)) return 'ambiguous'
  if (!cut) host.cuts.push({ index: hit.index, t: hit.t, node: n })
  return 'tee'
}

// Only plan endpoints need projection. Sweep route boxes in X and reject Y
// misses before solving for the nearest point on any actual cubic.
function findContacts(city, routes, jobs, radius) {
  const queue = jobs.filter(j => !j.snap).sort((a, b) => a.point[0] - b.point[0])
  if (!queue.length) return
  const sorted = [...routes.values()].sort((a, b) => a.box[0] - b.box[0])
  const active = new Set()
  let i = 0
  for (const job of queue) {
    const [x, y] = job.point
    while (i < sorted.length && sorted[i].box[0] <= x + radius) active.add(sorted[i++])
    const contacts = new Set()
    let nearby = null, wrongLevel = null
    for (const host of active) {
      if (host.box[2] < x - radius) { active.delete(host); continue }
      if (host === job.route || host.kind !== job.route.kind ||
          host.box[1] > y + radius || host.box[3] < y - radius) continue
      const hit = nearestOnChain(host.cubics, job.point)
      if (hit.distance > radius) continue
      const candidate = { targetId: host.id, distance: hit.distance }
      const failure=mismatch(city,job,host,hit)
      if (failure) {
        if (hit.distance <= WELD) wrongLevel = { ...candidate, status: failure }
        continue
      }
      if (hit.endpoint && hit.distance <= WELD) {
        contacts.add(root(host.ends[labels.indexOf(hit.endpoint)]))
        job.targetId ??= host.id
      } else if (!nearby || hit.distance < nearby.distance) {
        nearby = { ...candidate, status: hit.distance <= WELD ? 'unconfirmed' : 'gap' }
      }
    }
    const fixed = [...contacts].filter(n => n.status !== 'planned')
    if (fixed.length > 1) job.status = 'ambiguous'
    else if (contacts.size) {
      const target = fixed[0] ?? contacts.values().next().value
      job.status = join(job.node, target) ? 'joined' : 'ambiguous'
    } else Object.assign(job, wrongLevel ?? nearby ?? { status: 'open' })
  }
}

function splitEdges(route, emit) {
  const cuts = route.cuts.sort((a, b) => a.index - b.index || a.t - b.t)
  let from = route.ends[0], cubics = [], heights = [], part = 0, next = 0
  function close(to) {
    const edge = { id: route.id + '@' + part++, sourceId: route.id, kind: route.kind,
      from: root(from).id, to: root(to).id, cubics }
    if (route.heights) edge.heights = heights
    emit(edge, root(from), root(to))
    from = to
    cubics = []
    heights = []
  }
  for (const [i, c] of route.cubics.entries()) {
    let curve = copyCurve(c), h = route.heights?.slice(), prior = 0
    while (next < cuts.length && cuts[next].index === i) {
      const cut = cuts[next++]
      if (cut.t > prior) {
        const t = (cut.t - prior) / (1 - prior)
        const [left, right] = subdivide(curve, t)
        cubics.push(left)
        curve = right
        if (h) {
          const [a, b] = splitHeight(h, t)
          heights.push(a)
          h = b
        }
      }
      close(cut.node)
      prior = cut.t
    }
    cubics.push(curve)
    if (h) heights.push(h)
  }
  close(route.ends[1])
}

// Tangents at a node point OUT of each incident edge. The incoming train
// faces opposite its own tangent. Use the first nonzero control vector so
// endpoint handles collapsed onto their anchors still have a meaningful limit.
function outward(edge,from){
  const curves=edge.cubics
  const origin=from?curves[0][0]:curves.at(-1)[3]
  for(let i=0;i<curves.length;i++){
    const c=from?curves[i]:curves[curves.length-1-i]
    for(let j=1;j<=3;j++){
      const [x,y]=c[from?j:3-j]
      const dx=x-origin[0],dy=y-origin[1]
      if(Math.hypot(dx,dy)>1e-7)return [dx,dy]
    }
  }
  return null
}

export function railContinuations(edges,nodeId,sourceId,endpoint){
  const start=endpoint==='start'
  const incoming=edges.find(e=>e.sourceId===sourceId&&(start?e.from:e.to)===nodeId)
  const tangent=incoming&&outward(incoming,start)
  const options=[]
  if(tangent){
    const [a,b]=tangent
    for(const edge of edges){
      if(edge.sourceId===sourceId||edge.kind!=='rail')continue
      for(const from of [true,false]){
        if((from?edge.from:edge.to)!==nodeId)continue
        const ray=outward(edge,from)
        if(!ray)continue
        const [x,y]=ray
        const degrees=Math.atan2(Math.abs(a*y-b*x),-(a*x+b*y))*180/Math.PI
        const bearing=(Math.atan2(x,-y)*180/Math.PI+360)%360
        options.push({targetId:edge.sourceId,edgeId:edge.id,toward:from?'end':'start',deflection:degrees,bearing})
      }
    }
  }
  return options.sort((a,b)=>a.deflection-b.deflection)
}

export function buildTopology(city, features, options = {}) {
  const { focusId, kind, radius = 12, offset = 0, limit = 50, reportOpen = true } = options
  if (kind != null && !['road', 'rail'].includes(kind)) throw new Error('Choose road or rail.')
  if (!Number.isFinite(radius) || radius < 0 || radius > 100) throw new RangeError('Use a search radius from 0 to 100 m.')
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 1 || limit > 200)
    throw new RangeError('Use a nonnegative offset and a limit from 1 to 200.')
  const routes = routesFor(city, features, kind, focusId), jobs = []
  for (const route of routes.values()) if (route.feature) {
    for (const [i, n] of route.ends.entries()) {
      const job = { route, endpoint: labels[i], point: n.point, node: n, snap: route.feature.snaps?.[i] }
      if (job.snap) job.status = applySnap(city, routes, job)
      jobs.push(job)
    }
    const [a, b] = route.ends
    if (distance(a.point, b.point) <= WELD && (!route.profile||Math.abs(a.height-b.height)<=.25)) join(a, b)
  }
  findContacts(city, routes, jobs, Math.max(radius, WELD))

  const vertices = new Map(), edges = [], focusNodes = new Set(), parents = new Map()
  function component(id) {
    while (parents.get(id) !== id) {
      parents.set(id, parents.get(parents.get(id)))
      id = parents.get(id)
    }
    return id
  }
  let components = 0
  function emit(edge, a, b) {
    edges.push(edge)
    for (const n of [a, b]) {
      if (!vertices.has(n.id)) {
        vertices.set(n.id, n)
        parents.set(n.id, n.id)
        components++
      }
      n.degree++
      if (edge.sourceId === focusId) focusNodes.add(n.id)
    }
    const u = component(a.id), v = component(b.id)
    if (u !== v) { parents.set(u, v); components-- }
  }
  for (const route of routes.values()) splitEdges(route, emit)
  const issues = [], connections = [], junctions = [], nodes = []
  let issueCount = 0, junctionCount = 0, tees = 0
  for (const { parent, ...n } of vertices.values()) {
    nodes.push(n)
    if (n.status === 'tee') tees++
    if (n.degree >= 3 && (focusId == null || focusNodes.has(n.id))) {
      if (junctionCount >= offset && junctions.length < limit) junctions.push(n)
      junctionCount++
    }
  }
  for (const job of jobs) {
    const { route, endpoint, targetId, distance: gap } = job
    if (focusId != null && route.id !== focusId) continue
    const n = root(job.node), point = job.point.slice()
    let status = job.status
    if (!job.snap && status !== 'ambiguous' && n.degree >= 2) {
      status = root(route.ends[0]) === root(route.ends[1]) ? 'loop' : n.status === 'tee' ? 'tee' : 'joined'
    }
    const details = { id: route.id, endpoint, point, targetId, distance: gap }
    const intentional=route.feature.openEnds?.includes(endpoint)??false
    if (focusId != null) {
      const connection={ ...details, status, nodeId: n.id, height: n.height, degree: n.degree }
      if(intentional)connection.intentionalStub=true
      if(route.kind==='rail'&&(status==='joined'||status==='tee')){
        const options=railContinuations(edges,n.id,route.id,endpoint)
        connection.continuationCount=options.length
        connection.continuations=options.slice(0,12)
      }
      connections.push(connection)
    }
    if(intentional&&(status==='joined'||status==='tee'))status='stub-contact'
    if (!messages[status] || ((status === 'open' || status === 'gap') &&
        (intentional || (status === 'open' && !reportOpen)))) continue
    if (issueCount >= offset && issues.length < limit)
      issues.push({ ...details, code: status, message: messages[status] })
    issueCount++
  }
  const summary = { nodes: nodes.length, edges: edges.length, components, tees, junctions: junctionCount, issueCount }
  return { summary, issues, junctions, connections, nodes, edges }
}

export function inspectTopology(city, features, options) {
  const { summary, issues, junctions, connections } = buildTopology(city, features, options)
  return { summary, issues, junctions, connections }
}
