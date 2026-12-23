import test from 'node:test'
import assert from 'node:assert/strict'
import { inspectCorridor } from './corridor.mjs'
import { lineCubics } from '../spatial.mjs'

const near = (a, b, eps = 1e-6) => assert.ok(Number.isFinite(a) && Math.abs(a - b) < eps, a + ' differs from ' + b)
const codes = report => report.issues.map(i => i.code)
const route = (points, mode = 'ground') => ({ kind: 'road', mode, cubics: lineCubics(points) })
const road = route([[-64, 0], [64, 0]])
const bridge = { ...road, mode: 'bridge' }
const arch = { kind: 'rail', mode: 'bridge', cubics: [[[-50, 0], [-50, 100], [50, 100], [50, 0]]] }
const city = read => {
  const width = 257, depths = new Float32Array(width * width)
  for (let j = 0; j < width; j++) for (let i = 0; i < width; i++) depths[j * width + i] = read(i - 128, 128 - j)
  return {
    bounds: { minX: -128.5, minZ: -128.5, maxX: 128.5, maxZ: 128.5 },
    water: { width, height: width, scale: 1 }, depths
  }
}
const dry = city(() => 0)
const canal = city(x => x >= -32 && x < 32 ? 4 : 0)

test('half-width offsets both edges, and reversing the line swaps the affected side', () => {
  const shore = city((_, y) => y <= -6 ? 2 : 0)
  const normal = inspectCorridor(shore, road, { halfWidth: 8 })
  near(normal.summary.waterLength, 0)
  near(normal.summary.leftWaterLength, 128)
  near(normal.summary.rightWaterLength, 0)
  near(normal.summary.edgeOnlyLength, 128)
  assert.deepEqual(normal.samples[0].left, [-64, -8])
  assert.deepEqual(normal.samples[0].right, [-64, 8])
  assert.deepEqual(codes(normal), ['edge-water'])
  assert.deepEqual(normal.issues[0].point, normal.samples[0].left)
  const reversed = inspectCorridor(shore, route([[64, 0], [-64, 0]]), { halfWidth: 8 })
  near(reversed.summary.rightWaterLength, 128)
  near(reversed.summary.leftWaterLength, 0)
  assert.match(reversed.issues[0].message, /right/)
  assert.deepEqual(codes(inspectCorridor(shore, road, { halfWidth: 4 })), [])
})

test('ground, bridge and tunnel report water separately from structural checks', () => {
  const ground = inspectCorridor(canal, road, { step: 1, maxSpan: 15 })
  near(ground.summary.waterLength, 64, 1)
  near(ground.summary.edgeOnlyLength, 0)
  assert.deepEqual(codes(ground), ['water'])
  const result = inspectCorridor(canal, bridge, { maxSpan: 60, step: 1 })
  const [span] = result.spans
  assert.equal(span.complete, true)
  assert.equal(span.straight, true)
  assert.equal(result.summary.spanCount, 1)
  near(span.length, 64, 1)
  near(span.end - span.start, span.length)
  near(span.from[0], span.start - 64)
  near(span.to[0], span.end - 64)
  near(result.summary.longestSpan, span.length)
  near(result.summary.maxDeviation, 0)
  assert.deepEqual(codes(result), ['span-length'])
  assert.deepEqual(codes(inspectCorridor(canal, bridge, { maxSpan: 70 })), [])
  assert.deepEqual(codes(inspectCorridor(canal, { ...road, mode: 'tunnel' }, { maxSpan: 15 })), [])
})

test('wet banks use the full footprint, including a skew crossing with a longer required deck', () => {
  const skew = city((x, y) => Math.abs(x + y) < 16 ? 1 : 0)
  const result = inspectCorridor(skew, bridge, { halfWidth: 10, maxSpan: 45, step: 0.5 })
  near(result.summary.waterLength, 31.8, 1)
  near(result.summary.longestSpan, 51.8, 1)
  near(result.summary.edgeOnlyLength, 20, 1)
  assert.deepEqual(codes(result), ['span-length'])
})

test('curved wet span warns and localizes the tight radius without modifying the feature', () => {
  const before = structuredClone(arch)
  const result = inspectCorridor(canal, arch, { minRadius: 40, halfWidth: 5 })
  near(result.summary.length, 200, 0.002)
  near(result.summary.minRadius, 37.5)
  assert.equal(result.spans[0].straight, false)
  assert.ok(result.summary.maxDeviation > 5)
  assert.deepEqual(codes(result), ['radius', 'curved-span'])
  near(result.issues[0].point[0], 0)
  near(result.issues[0].point[1], 75)
  assert.ok(result.spans[0].end - result.spans[0].start > result.spans[0].length)
  assert.deepEqual(codes(inspectCorridor(canal, arch, { minRadius: 30, straightTolerance: 100 })), [])
  assert.deepEqual(arch, before)
})

test('misaligned approaches remain possible if bends stay on land', () => {
  const approach = route([[-100, 32], [-80, 0], [80, 0], [100, 35]], 'bridge')
  const result = inspectCorridor(canal, approach, { minRadius: 30, straightTolerance: 0 })
  assert.deepEqual(codes(result), ['radius'])
  assert.equal(result.summary.minRadius, 0)
  assert.equal(result.spans[0].straight, true)
  near(result.summary.maxDeviation, 0)
})

test('collinear reversal and cusp cannot pass the straight-span check', () => {
  const reversal = route([[-64, 0], [12, 0], [-12, 0], [64, 0]], 'bridge')
  const result = inspectCorridor(canal, reversal, { minRadius: 1 })
  near(result.spans[0].deviation, 0)
  assert.equal(result.spans[0].straight, false)
  assert.deepEqual(codes(result), ['radius', 'curved-span'])
  const cusp = { ...bridge, cubics: [[[-64, 0], [40, 0], [40, 0], [-64, 0]]] }
  const cuspResult = inspectCorridor(canal, cusp, { minRadius: 1 })
  assert.equal(cuspResult.summary.minRadius, 0)
  assert.deepEqual(codes(cuspResult), ['radius', 'curved-span'])
})

test('off-map edges never become dry cells or verify a bank', () => {
  const top = route([[-64, -126], [64, -126]], 'bridge')
  const result = inspectCorridor(canal, top, { halfWidth: 8, maxSpan: 1 })
  assert.equal(result.summary.coverageComplete, false)
  near(result.summary.unknownLength, 128)
  assert.equal(result.summary.leftWaterLength, null)
  assert.equal(result.summary.edgeOnlyLength, null)
  assert.equal(result.summary.longestSpan, null)
  assert.equal(result.summary.maxDeviation, null)
  assert.equal(result.samples[0].leftWet, null)
  assert.equal(result.spans[0].complete, false)
  assert.equal(result.spans[0].straight, null)
  assert.deepEqual(codes(result), ['off-map', 'span-incomplete'])
  assert.deepEqual(result.issues[0].point, [-64, -134])
})

test('missing raster, gaps in coverage and a bridge ending in water yield distinct warnings', () => {
  const missing = inspectCorridor({ bounds: dry.bounds }, bridge)
  assert.deepEqual(codes(missing), ['missing-water'])
  assert.equal(missing.summary.waterLength, null)
  near(missing.summary.unknownLength, missing.summary.length)
  assert.equal(missing.summary.spanCount, 0)
  const gap = city(x => Math.abs(x) < 6 ? NaN : Math.abs(x) < 35 ? 3 : 0)
  const partial = inspectCorridor(gap, bridge)
  assert.deepEqual(codes(partial), ['missing-water', 'span-incomplete', 'span-incomplete'])
  assert.equal(partial.summary.spanCount, 2)
  assert.ok(partial.summary.unknownLength > 6)
  const end = inspectCorridor(canal, route([[-64, 0], [0, 0]], 'bridge'))
  assert.deepEqual(codes(end), ['span-incomplete'])
  assert.equal(end.summary.coverageComplete, true)
  assert.equal(end.spans[0].complete, false)
})

test('summary uses all spans while preview and issue pages remain bounded', () => {
  const islands = city(x => Math.abs(x + 34) < 10 || Math.abs(x - 34) < 16 ? 3 : 0)
  const limited = inspectCorridor(islands, bridge, { maxSpan: 10, limit: 1, sampleLimit: 5 })
  assert.equal(limited.summary.spanCount, 2)
  assert.equal(limited.summary.issueCount, 2)
  assert.equal(limited.issues.length, 1)
  assert.equal(limited.spans.length, 1)
  assert.ok(limited.summary.longestSpan > limited.spans[0].length)
  assert.equal(limited.samples.length, 5)
  assert.deepEqual(limited.samples[0].point, [-64, 0])
  assert.deepEqual(limited.samples.at(-1).point, [64, 0])
  assert.deepEqual(inspectCorridor(dry, road, { sampleLimit: 0 }).samples, [])
  assert.equal(inspectCorridor(dry, road).summary.minRadius, null)
})

test('zero length handles keep valid endpoint normals and invalid inputs fail visibly', () => {
  const flat = { ...road, cubics: [[[0, 0], [0, 0], [100, 0], [100, 0]]] }
  const sample = inspectCorridor(dry, flat, { halfWidth: 6 }).samples
  assert.deepEqual(sample[0].left, [0, -6])
  assert.deepEqual(sample.at(-1).left, [100, -6])
  for (const options of [{ halfWidth: -1 }, { maxSpan: -1 }, { minRadius: NaN }, { step: 0 }, { step: 0.00001 },
    { limit: 201 }, { sampleLimit: -1 }, { straightTolerance: -1 }, { waterThreshold: -1 }])
    assert.throws(() => inspectCorridor(dry, road, options))
  assert.throws(() => inspectCorridor({}, road))
  assert.throws(() => inspectCorridor(dry, { ...road, kind: 'pin' }))
  assert.throws(() => inspectCorridor(dry, { ...road, mode: 'floating' }))
  assert.throws(() => inspectCorridor(dry, { ...road, cubics: [...road.cubics, ...road.cubics] }))
})
