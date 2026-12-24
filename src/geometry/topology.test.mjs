import test from 'node:test'
import assert from 'node:assert/strict'
import { lineCubics } from '../spatial.mjs'
import { pointOnCubic } from './curves.mjs'
import { buildTopology, inspectTopology } from './topology.mjs'

const city = (...network) => ({
  id: 'fixture-1', network, bounds: { minX: -500, maxX: 500, minZ: -500, maxZ: 500 },
  terrain: { width: 2, height: 2, scale: 1 }, heights: new Uint16Array(4).fill(100)
})
const base = (nodes = [1, 2], left = 0, right = 100, y = 0, heights = [100, 100, 100, 100]) => ({
  nodes, kind: 'rails', pts: [0, 1 / 3, 2 / 3, 1].flatMap((t, i) => [left + (right - left) * t, heights[i], -y])
})
const plan = (id, points, extra = {}) => ({
  id, snapshot: 'fixture-1', kind: 'rail', status: 'accepted', mode: 'ground', cubics: lineCubics(points), ...extra
})
const hit = (id, point, endpoint = null) => ({ id, point, endpoint })
const spur = (id, x, extra = {}) => plan(id, [[x, 0], [x, 80]], {
  snaps: [hit('base-0', [x, 0]), null], ...extra
})
const part = (graph, id) => graph.edges.filter(e => e.sourceId === id)
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-7, a + ' differs from ' + b)

test('a designed junction must agree with the actual deck within 0.25 metres',()=>{
  const design=(a,b)=>({points:[{fraction:0,height:a,transition:0},{fraction:1,height:b,transition:0}]})
  const trunk=plan('main',[[0,0],[100,0]],{mode:'bridge',design:design(110,112)})
  const branch=h=>spur('branch',50,{snaps:[hit('main',[50,0]),null],mode:'bridge',design:design(h,110)})
  const inspect=(features)=>inspectTopology(city(base()),features,{focusId:'branch'}).connections[0]
  assert.equal(inspect([trunk,branch(110)]).status,'height')
  assert.equal(inspect([trunk,branch(111.1)]).status,'tee')
  assert.equal(inspect([spur('branch',50,{design:design(101,100)})]).status,'height')
  assert.equal(inspect([spur('branch',50,{design:design(100,100)})]).status,'tee')
})

test('saved node IDs survive offset controls, while identical coordinates and crossing kinds stay distinct', () => {
  const c = city(
    base([11, 12]), base([12, 13], 108, 200),
    base([14, 15], 100, 225), { ...base([12, 13], 108, 200), kind: 'roads' }
  )
  const g = buildTopology(c, [])
  assert.equal(g.summary.components, 3)
  assert.equal(g.edges[0].to, g.edges[1].from)
  assert.notEqual(g.edges[0].to, g.edges[2].from)
  assert.notEqual(g.edges[1].from, g.edges[3].from)
  assert.equal(g.nodes.find(n => n.id === g.edges[0].to).savedId, 12)
  assert.equal(g.edges[1].cubics[0][0][0], 108)
  assert.deepEqual(g.issues, [])
  assert.equal(buildTopology(c, [], { kind: 'road' }).edges[0].sourceId, 'base-3')
})

test('missing node IDs use identical XYZ only, with no implicit joins between stacked tracks', () => {
  const c = city(base([]), base([], 100, 150), base([], 150, 200, 0, [108, 108, 108, 108]))
  assert.equal(buildTopology(c, []).summary.components, 2)
})

test('two tees split the same saved edge in travel order, preserving the full 3D shape', () => {
  const c = city(base([10, 11], 0, 100, 0, [100, 102, 103, 101]))
  const features = [spur('last', 75), spur('first', 25)]
  const before = structuredClone([c, features])
  const g = buildTopology(c, features, { focusId: 'last' })
  assert.deepEqual(g.summary, { nodes: 6, edges: 5, components: 1, tees: 2, junctions: 1, issueCount: 1 })
  const host = part(g, 'base-0')
  assert.equal(host[1].to, part(g, 'last')[0].from)
  assert.equal(host[0].to, part(g, 'first')[0].from)
  assert.equal(g.junctions[0].degree, 3)
  assert.equal(g.junctions[0].status, 'tee')
  assert.deepEqual(g.connections.map(x => x.status), ['tee', 'open'])
  assert.deepEqual(g.issues.map(x => [x.id, x.endpoint]), [['last', 'end']])
  const spans = [0, 0.25, 0.75, 1]
  for (const [i, edge] of host.entries()) for (const local of [0, 0.5, 1]) {
    const t = spans[i] + local * (spans[i + 1] - spans[i])
    const profile = edge.cubics[0].map(([x], k) => [x, edge.heights[0][k]])
    const [x, h] = pointOnCubic(profile, local)
    near(x, t * 100)
    near(h, pointOnCubic([[0, 100], [0, 102], [0, 103], [0, 101]], t)[1])
  }
  g.edges[0].cubics[0][0][0] = -410
  g.edges.at(-1).cubics[0][0][0] = -420
  assert.deepEqual([c, features], before)
})

test('the local cubic height controls compatibility at the foot and crown of a ramp', () => {
  const c = city(base([1, 2], 0, 100, 0, [100, 120, 120, 100]))
  const ground = buildTopology(c, [spur('low', 2)], { focusId: 'low' })
  assert.equal(ground.summary.tees, 1)
  near(ground.connections[0].height, 101.176)
  const high = buildTopology(c, [spur('high', 50, { mode: 'bridge' })], { focusId: 'high' })
  near(high.connections[0].height, 115)
  const rejected = buildTopology(c, [spur('low', 50)], { focusId: 'low', reportOpen: false })
  assert.equal(rejected.summary.components, 2)
  assert.equal(rejected.summary.tees, 0)
  assert.deepEqual(rejected.issues.map(i => i.code), ['level'])
  assert.equal(rejected.connections[0].status, 'level')
  assert.equal(part(rejected, 'base-0').length, 1)
  const tunnel = city(base([1, 2], 0, 100, 0, [95, 93, 91, 95]))
  assert.equal(buildTopology(tunnel, [spur('below', 50, { mode: 'tunnel' })]).summary.tees, 1)
  assert.equal(buildTopology({ ...c, heights: null }, [spur('unknown', 20)]).issues[0].code, 'level')
})

test('road to rail snaps and stale saved references never join', () => {
  for (const [extra, code] of [
    [{ kind: 'road' }, 'incompatible'],
    [{ snapshot: 'older' }, 'stale'],
    [{ snaps: [hit('missing', [25, 0])] }, 'stale'],
    [{ snaps: [hit('base-0', [30, 0])] }, 'stale'],
    [{ snaps: [hit('base-0', [25, 0], 'start')] }, 'stale']
  ]) {
    const g = buildTopology(city(base()), [spur('candidate', 25, extra)], { reportOpen: false })
    assert.equal(g.summary.components, 2)
    assert.equal(g.summary.tees, 0)
    assert.equal(g.issues[0].code, code)
  }
})

test('interior crossings, unconfirmed contacts, gaps and deliberate stubs stay disconnected', () => {
  const crossing = plan('cross', [[75, -20], [75, 20]], { mode: 'bridge' })
  const touch = plan('touch', [[45, 0], [45, 65]], { openEnds: ['end'] })
  const gap = plan('gap', [[10, 4], [10, 66]], { openEnds: ['end'] })
  const g = buildTopology(city(base()), [crossing, touch, gap], { reportOpen: false })
  assert.equal(g.summary.components, 4)
  assert.equal(g.summary.tees, 0)
  assert.deepEqual(g.issues.map(i => i.code), ['unconfirmed', 'gap'])
  near(g.issues[1].distance, 4)
  assert.equal(g.issues[1].targetId, 'base-0')
  assert.equal(g.issues[1].endpoint, 'start')
  assert.equal(buildTopology(city(base()), [gap], { radius: 3, reportOpen: false }).summary.issueCount, 0)
})

test('repeated snaps at an internal plan knot yield one four-way node with no zero-length pieces', () => {
  const host = plan('host', [[0, 0], [30, 0], [30, 50]])
  const a = plan('a', [[30, 0], [30, -60]], { snaps: [hit('host', [30, 0])] })
  const b = plan('b', [[90, 0], [30, 0]], { snaps: [null, hit('host', [30, 0])] })
  const g = buildTopology(city(), [a, host, b], { focusId: 'host' })
  assert.equal(g.summary.tees, 1)
  assert.equal(g.junctions[0].degree, 4)
  assert.deepEqual(part(g, 'host').map(e => e.cubics.length), [1, 1])
  assert.equal(part(g, 'a')[0].from, part(g, 'b')[0].to)
})

test('a curved host is split on the curve itself and a different planned deck stays detached', () => {
  const curve = [[0, 0], [0, 100], [100, 100], [100, 0]]
  const point = pointOnCubic(curve, 0.375)
  const host = plan('arc', [], { cubics: [curve] })
  const branch = plan('lead', [point, [30, 160]], { snaps: [hit(host.id, point)] })
  const g = buildTopology(city(), [host, branch])
  const [left, right] = part(g, 'arc')
  near(pointOnCubic(left.cubics[0], 0.5)[0], pointOnCubic(curve, 0.1875)[0])
  near(pointOnCubic(right.cubics[0], 0.5)[1], pointOnCubic(curve, 0.6875)[1])
  assert.equal(left.to, right.from)
  assert.equal(right.from, part(g, 'lead')[0].from)
  const separated = buildTopology(city(), [host, { ...branch, mode: 'bridge' }], { focusId: branch.id })
  assert.equal(separated.summary.components, 2)
  assert.equal(separated.connections[0].status, 'level')
})

test('a closed alignment is a loop, and coincident plan endpoints join without an interior split', () => {
  const loop = plan('balloon', [[0, 0], [0, 20], [20, 20], [0, 0]])
  const g = buildTopology(city(), [loop], { focusId: loop.id })
  assert.deepEqual(g.connections.map(c => c.status), ['loop', 'loop'])
  assert.equal(g.summary.nodes, 1)
  assert.equal(g.nodes[0].degree, 2)
  const chain = [plan('one', [[0, 0], [10, 0]]), plan('two', [[10, 0], [20, 0]])]
  const joined = buildTopology(city(), chain, { focusId: 'two', radius: 0 })
  assert.equal(joined.summary.components, 1)
  assert.equal(joined.summary.tees, 0)
  assert.equal(joined.connections[0].status, 'joined')
  assert.equal(joined.edges[0].to, joined.edges[1].from)
})

test('distinct saved nodes on coincident decks cannot be connected by a plan endpoint', () => {
  const c = city(base([1, 2]), base([3, 4], 100, 250))
  const branch = plan('end', [[100, 0], [100, 40]])
  const ambiguous = buildTopology(c, [branch], { focusId: 'end' })
  assert.equal(ambiguous.summary.components, 3)
  assert.equal(ambiguous.connections[0].status, 'ambiguous')
  const explicit = { ...branch, snaps: [hit('base-1', [100, 0], 'start')] }
  const g = buildTopology(c, [explicit], { focusId: 'end' })
  assert.equal(g.summary.components, 2)
  assert.equal(g.connections[0].status, 'joined')
  assert.equal(g.edges[2].from, g.edges[1].from)
  assert.notEqual(g.edges[2].from, g.edges[0].to)
})

test('review preview substitutes the original and limits output to the chosen route', () => {
  const c = city(base())
  const main = spur('original', 15)
  const preview = spur('proposal', 30, { status: 'review', sourceId: main.id })
  const draft = spur('draft', 70, { status: 'draft' })
  const features = [main, preview, draft, spur('retired', 50, { status: 'archived' }), spur('another', 85)]
  const normal = inspectTopology(c, features)
  assert.deepEqual(normal.issues.map(i => i.id), ['original', 'another'])
  assert.equal(normal.connections.length, 0)
  const focused = inspectTopology(c, features, { focusId: preview.id })
  assert.equal(focused.summary.tees, 2)
  assert.equal(focused.summary.issueCount, 1)
  assert.equal(focused.issues[0].id, preview.id)
  assert.equal(focused.summary.junctions, 1)
  near(focused.junctions[0].point[0], 30)
  assert.equal(focused.edges, undefined)
  assert.equal(focused.nodes, undefined)
  assert.equal(inspectTopology(c, features, { focusId: draft.id }).summary.tees, 3)
  assert.throws(() => inspectTopology(c, features, { focusId: 'retired' }))
})

test('independent issue and junction pages are bounded, with totals retained', () => {
  const c = city(base())
  const branches = [10, 30, 50, 70, 90].map(x => spur('spur' + x, x))
  const page = inspectTopology(c, branches, { limit: 2, offset: 2 })
  assert.equal(page.summary.issueCount, 5)
  assert.equal(page.summary.junctions, 5)
  assert.equal(page.junctions.length, 2)
  assert.deepEqual(page.issues.map(i => i.id), ['spur50', 'spur70'])
  for (const opts of [{ limit: 201 }, { limit: 0 }, { offset: -1 }, { radius: NaN }, { kind: 'air' }])
    assert.throws(() => inspectTopology(c, branches, opts))
})

test('tee deflections use the two split tangents, with bearings independent of host direction',()=>{
  for(const host of [base(),base([2,1],100,0)]){
    const f=plan('branch',[[50,0],[100,50]],{snaps:[hit('base-0',[50,0]),null]})
    const c=inspectTopology(city(host),[f],{focusId:f.id}).connections[0]
    assert.equal(c.status,'tee')
    assert.equal(c.continuationCount,2)
    const [west,east]=c.continuations
    near(west.deflection,45);near(east.deflection,135)
    near(west.bearing,270);near(east.bearing,90)
    assert.equal(west.targetId,'base-0')
    assert.notEqual(west.edgeId,east.edgeId)
  }
})

test('rail junctions compare end tangents, including collapsed handles and curved arms',()=>{
  const arriving=plan('lead',[[-100,0],[0,0]])
  const departing=plan('curve',[[0,0],[40,120]])
  departing.cubics=[[[0,0],[0,0],[35,0],[40,120]]]
  const result=inspectTopology(city(),[arriving,departing],{focusId:'lead'})
  const [a,b]=result.connections
  assert.equal(a.continuations,undefined)
  near(b.continuations[0].deflection,0)
  near(b.continuations[0].bearing,90)
  const reverse=inspectTopology(city(),[arriving,departing],{focusId:'curve'})
  near(reverse.connections[0].continuations[0].bearing,270)
})

test('a deliberate stub hides only an open end or a gap, never a contact or a different deck',()=>{
  const inspect=(x,y,mode='ground')=>inspectTopology(city(base()),[
    plan('lead',[[x,y],[x,130]],{mode,openEnds:['start','end']})
  ],{focusId:'lead'})
  const gap=inspect(70,4)
  assert.equal(gap.summary.issueCount,0)
  assert.equal(gap.connections[0].intentionalStub,true)
  assert.equal(gap.connections[0].status,'gap')
  assert.equal(inspect(70,0).issues[0].code,'unconfirmed')
  assert.equal(inspect(0,0).issues[0].code,'stub-contact')
  assert.equal(inspect(0,0,'bridge').issues[0].code,'level')
})
