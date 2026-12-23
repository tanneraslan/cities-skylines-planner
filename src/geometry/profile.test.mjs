import test from 'node:test'
import assert from 'node:assert/strict'
import { compileProfile, verticalProfile } from './profile.mjs'
import { lineCubics } from '../spatial.mjs'

const near = (a, b, eps = 1e-8) => assert.ok(Math.abs(a - b) < eps, a + ' differs from ' + b)
const p = (fraction, height, transition = 0) => ({ fraction, height, transition })
const flat = height => ({ points: [p(0, height), p(1, height)] })
const main = lineCubics([[0, 0], [1000, 0]])
const dry = { elevation: () => 187, water: () => 0 }
const crest = { limit: 0.95, clearance: 5, points: [p(0, 184), p(0.5, 190, 200), p(1, 188)] }
const codes = r => r.issues.map(i => i.code)

test('straight tangent uses signed percent and holds both endpoints without changing the input', () => {
  const design = { points: [p(0, 188), p(1, 184)] }, before = structuredClone(design)
  const r = compileProfile(1000, design)
  assert.deepEqual(r.at(0), { height: 188, grade: -0.4 })
  assert.deepEqual(r.at(750), { height: 185, grade: -0.4 })
  assert.deepEqual(r.at(1000), { height: 184, grade: -0.4 })
  near(r.netGrade, -0.4)
  near(r.maxGrade, 0.4)
  assert.deepEqual(design, before)
  assert.throws(() => r.at(-1), /outside/)
  assert.throws(() => r.at(1001), /outside/)
  assert.throws(() => r.at(NaN), /outside/)
})

test('symmetric parabolic transition matches both tangent heights and endpoint slopes', () => {
  const r = compileProfile(1000, crest)
  const c = r.controls[1]
  assert.equal(c.begin, 400)
  assert.equal(c.end, 600)
  assert.equal(c.height, 190)
  near(c.actualHeight, 189.6)
  near(r.at(400).grade, 1.2)
  near(r.at(400).height, 188.8)
  near(r.at(500).grade, 0.4)
  near(r.at(550).grade, 0)
  near(r.at(550).height, 189.7)
  near(r.at(600).grade, -0.4)
  near(r.at(600).height, 189.6)
  for (const s of [400, 475, 550, 600]) {
    const derivative = (r.at(s + 0.001).height - r.at(s - 0.001).height) / 0.002
    near(100 * derivative, r.at(s).grade, 0.00001)
  }
})

test('grade and ground earthwork extrema retain critical locations even on a coarse sampling grid', () => {
  const result = verticalProfile(main, crest, { ...dry, step: 1000 })
  assert.deepEqual(codes(result), ['grade'])
  near(result.maxGrade, 1.2)
  near(result.netGrade, 0.4)
  near(result.fill.delta, 2.7)
  near(result.fill.distance, 550)
  near(result.cut.delta, -3)
  near(result.cut.distance, 0)
  for (const s of [0, 400, 500, 550, 600, 1000]) assert.ok(result.profile.some(r => r.distance === s))
  const issue = result.issues[0]
  assert.equal(issue.index, 0)
  assert.deepEqual(issue.point, [issue.distance, 0])
  assert.match(issue.message, /1\.20%.*0\.95%/)
})

test('an abrupt join is reported at its actual chain station and keeps its outgoing grade', () => {
  const turns = lineCubics([[0, 0], [100, 0], [100, 900]])
  const design = { points: [p(0, 184), p(0.373, 186), p(1, 183)] }
  for (const step of [5, 300]) {
    const r = verticalProfile(turns, design, { ...dry, step })
    assert.deepEqual(codes(r), ['abrupt'])
    const [issue] = r.issues
    assert.equal(issue.distance, 373)
    assert.equal(issue.index, 1)
    assert.deepEqual(issue.point, [100, 273])
    assert.match(issue.message, /without a vertical curve/)
    near(r.profile.find(row => row.distance === 373).grade, -300 / 627)
  }
  const straight = { points: [p(0, 184), p(0.5, 185), p(1, 186)] }
  assert.deepEqual(codes(verticalProfile(turns, straight, dry)), [])
})

test('curved plan geometry uses station along the arc, independently of Bézier parameter', () => {
  const arch = [[[0, 0], [0, 100], [100, 100], [100, 0]]]
  const report = verticalProfile(arch, { limit: 5, points: [p(0, 190), p(0.5, 191), p(1, 190)] }, { ...dry, step: 80 })
  near(report.length, 200, 0.002)
  const [issue] = report.issues
  near(issue.point[0], 50, 0.002)
  near(issue.point[1], 75, 0.002)
  assert.equal(issue.code, 'abrupt')
})

test('sag transition gives positive offset, and adjacent transitions may touch but cannot overlap', () => {
  const points = [p(0, 110), p(0.25, 108, 500), p(0.75, 112, 500), p(1, 110)]
  const r = compileProfile(1000, { points })
  near(r.at(250).height, 109)
  near(r.at(750).height, 111)
  near(r.at(500).height, 110)
  near(r.at(500).grade, 0.8)
  near(r.maxGrade, 0.8)
  const overlap = [p(0, 0), p(0.4, 1, 300), p(0.5, 2, 100), p(1, 4)]
  assert.throws(() => compileProfile(1000, { points: overlap }), /overlap/)
  assert.throws(() => compileProfile(1000, { points: [p(0, 0), p(0.9, 10, 220), p(1, 2)] }), /endpoint/)
})

test('bridge clearance uses water surface, excludes dry cells and never counts deck height as fill', () => {
  const options = { mode: 'bridge', elevation: x => x < 250 ? 198 : 180, water: x => x >= 400 && x < 600 ? 5 : 0 }
  const low = verticalProfile(main, flat(189), options)
  assert.equal(low.cut, null)
  assert.equal(low.fill, null)
  near(low.minClearance, 4)
  near(low.waterLength, 200)
  assert.deepEqual(codes(low), ['clearance'])
  assert.deepEqual(low.issues[0].point, [400, 0])
  assert.deepEqual(codes(verticalProfile(main, flat(190), options)), [])
  const noRiver = verticalProfile(main, flat(184), { ...options, water: () => 0 })
  assert.equal(noRiver.minClearance, null)
  assert.deepEqual(codes(noRiver), [])
  assert.deepEqual(codes(verticalProfile(main, flat(190), { ...options, mode: 'ground' })), ['water'])
})

test('tunnel checks ground cover under water, even with no water depth callback', () => {
  const opt = { mode: 'tunnel', elevation: x => x > 700 ? 180 : 185, water: x => x > 700 ? 9 : 0 }
  const tunnel = verticalProfile(main, flat(177), opt)
  assert.equal(tunnel.minCover, 3)
  assert.equal(tunnel.minClearance, null)
  assert.equal(tunnel.cut, null)
  assert.deepEqual(codes(tunnel), ['cover'])
  assert.equal(tunnel.issues[0].distance, 705)
  const pass = verticalProfile(main, flat(175), { ...opt, water: undefined })
  assert.equal(pass.minCover, 5)
  assert.deepEqual(codes(pass), [])
})

test('unknowns yield coverage warnings and cannot create fictitious clearance or fill', () => {
  const bridge = verticalProfile(main, flat(198), { ...dry, mode: 'bridge', water: () => true })
  assert.equal(bridge.minClearance, null)
  assert.deepEqual(codes(bridge), ['missing-depth'])
  const unknown = verticalProfile(main, flat(198), { mode: 'bridge' })
  assert.deepEqual(codes(unknown), ['missing-elevation', 'missing-water'])
  const noGround = verticalProfile(main, flat(198), { ...dry, elevation: () => NaN })
  assert.equal(noGround.fill, null)
  assert.equal(noGround.cut, null)
  assert.deepEqual(codes(noGround), ['missing-elevation'])
})

test('invalid controls, grades, spacing, modes and alignments are rejected', () => {
  for (const points of [
    [], [p(0, 0)], [p(0.2, 100), p(1, 120)], [p(0, 100), p(0.8, 120)],
    [p(0, 0), p(0.5, 1), p(0.5, 2), p(1, 3)], [p(0, 0), p(0.6, 2), p(0.5, 1), p(1, 3)],
    [p(0, 0), p(1, 100, 1)], [p(0, 0, 50), p(1, 0)], [p(0, 0), p(0.6, 20, -2), p(1, 10)],
    [p(0, Infinity), p(1, 0)], [p(0, 0), p(NaN, 1), p(1, 1)]
  ]) assert.throws(() => compileProfile(1000, { points }))
  for (const options of [{ limit: 0 }, { limit: Infinity }, { clearance: -1 }])
    assert.throws(() => compileProfile(1000, { ...flat(184), ...options }))
  assert.throws(() => verticalProfile([], flat(184)))
  assert.throws(() => verticalProfile(main, flat(184), { step: 0 }))
  assert.throws(() => verticalProfile(main, flat(184), { mode: 'other' }))
  assert.throws(() => verticalProfile([...main, ...main], flat(184)))
})
