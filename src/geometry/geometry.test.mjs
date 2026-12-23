import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDesign, analyzeRoute, auditNetwork, fitStroke, measureChain, nearestOnChain, pointOnCubic,
  sampleChain, snapAndSplit, snapEndpoints, splitChain, splitCubic } from './index.mjs';

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, a + ' differs from ' + b);
const d = ([x, y], [u, v]) => Math.hypot(x - u, y - v);
const line = (a, b) => fitStroke([a, b]);
const arch = [[0, 0], [0, 100], [100, 100], [100, 0]];
const trunk = { id: 'main', kind: 'rail', level: 0, cubics: [arch] };
const eastWest = { id: 'EW', cubics: line([0, 0], [100, 0]) };
const codes = report => report.issues.map(issue => issue.code);

test('freehand fitting removes resampled points and stays within the error budget', () => {
  const points = Array.from({ length: 320 }, (_, i) => [i, Math.sin(i / 29) * 18 + Math.cos(i) / 5]);
  points.splice(0, 0, points[0]);
  const curves = fitStroke(points, { tolerance: 3 });
  assert.ok(curves.length < 25);
  assert.deepEqual(curves[0][0], points[0]);
  assert.deepEqual(curves.at(-1)[3], points.at(-1));
  for (const p of points) assert.ok(nearestOnChain(curves, p).distance <= 3.00001);
  for (let i = 1; i < curves.length; i++) {
    const a = curves[i - 1][2], b = curves[i][0], c = curves[i][1];
    assert.deepEqual(curves[i - 1][3], b);
    near((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]), 0);
  }
  curves[0][0][0] = 123;
  assert.equal(points[0][0], 0);
});
test('closed strokes keep a real ring even when tolerance exceeds its size', () => {
  const square = [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]];
  const ring = fitStroke(square, { closed: true, tolerance: 100 });
  assert.ok(ring.length >= 3);
  assert.deepEqual(ring[0][0], ring.at(-1)[3]);
  assert.deepEqual(fitStroke(square.slice(0, 4), { closed: true, tolerance: 100 }), ring);
  assert.deepEqual(fitStroke([[0, 0], [1, 0], [2, 0]], { closed: true }), []);
  assert.deepEqual(fitStroke([[0, 0], [1, 0], [-2, 0]], { closed: true }), []);
});
test('minimal input, disconnected curves, invalid parameters and sample bounds', () => {
  assert.deepEqual(fitStroke([]), []);
  assert.deepEqual(fitStroke([[1, 2], [1, 2]]), []);
  assert.deepEqual(sampleChain([]), []);
  assert.equal(measureChain([]), 0);
  assert.equal(nearestOnChain([], [1, 2]), null);
  assert.throws(() => fitStroke([[0, 1], [2, NaN]]));
  assert.throws(() => fitStroke([], { tolerance: -2 }));
  assert.throws(() => sampleChain([arch, arch]));
  assert.throws(() => sampleChain([arch], 0));
  assert.throws(() => sampleChain([arch], 0.000001));
  assert.throws(() => splitCubic(arch, 1.05));
  assert.throws(() => splitChain([arch], 10, 0.5));
  assert.throws(() => snapEndpoints([arch], [], { mode: 'unknown' }));
  assert.throws(() => analyzeRoute([arch], { mode: 'flyover' }));
});
test('arc length, arc-distance sampling, anchors and exact endpoints', () => {
  near(measureChain([arch]), 200, 0.002);
  const samples = sampleChain([arch], 5);
  assert.ok(samples.length >= 41);
  for (let i = 1; i < samples.length; i++) assert.ok(d(samples[i], samples[i - 1]) <= 5.001);
  const chain = [arch, ...line([100, 0], [100, 4])];
  assert.deepEqual(sampleChain(chain, 300).slice(-2), [[100, 0], [100, 4]]);
  assert.deepEqual(sampleChain([[[0, 0], [0, 0], [0, 0], [30, 0]]], 10), [[0, 0], [10, 0], [20, 0], [30, 0]]);
  assert.deepEqual(sampleChain([Array(4).fill([0, 0])]), [[0, 0]]);
});
test('projection finds the minimum on cubic interiors, at knots and at endpoints', () => {
  const p = nearestOnChain([arch], [50, 81]);
  near(p.distance, 6);
  near(p.t, 0.5);
  assert.equal(p.index, 0);
  assert.equal(p.endpoint, null);
  const hit = nearestOnChain(line([100, 100], [200, 200]), [90, 90]);
  assert.equal(hit.endpoint, 'start');
  assert.deepEqual(hit.point, [100, 100]);
  const chain = [...line([0, 0], [22, 0]), ...line([22, 0], [22, 20])];
  const knot = nearestOnChain(chain, [22, 0]);
  assert.equal(knot.index, 1);
  assert.equal(knot.t, 0);
  assert.equal(knot.endpoint, null);
  const nonuniform = nearestOnChain([[[0, 0], [0, 0], [0, 0], [80, 0]]], [10, 25]);
  near(nonuniform.t, 0.5);
  near(nonuniform.distance, 25);
});
test('projection on loops and random backtracking cubics beats a dense reference grid', () => {
  let seed = 209;
  const random = () => (seed = (1664525 * seed + 1013904223) >>> 0) / 2 ** 32;
  const point = () => [random() * 2000 - 1000, random() * 2000 - 1000];
  for (let i = 0; i < 80; i++) {
    const c = Array.from({ length: 4 }, point);
    if (i % 4 === 0) c[3] = c[0];
    const p = point(), best = nearestOnChain([c], p);
    assert.ok(best.t >= 0 && best.t <= 1);
    for (let k = 0; k <= 500; k++) assert.ok(best.distance <= d(pointOnCubic(c, k / 500), p) + 1e-6);
  }
});
test('de Casteljau splitting does not move the parent curve', () => {
  for (const t of [0, 0.01, 0.37, 0.9, 1]) {
    const [a, b] = splitCubic(arch, t);
    assert.deepEqual(a[3], b[0]);
    for (const k of [0, 0.25, 0.5, 0.75, 1]) {
      near(d(pointOnCubic(a, k), pointOnCubic(arch, k * t)), 0);
      near(d(pointOnCubic(b, k), pointOnCubic(arch, t + k * (1 - t))), 0);
    }
    const sides = splitChain([arch], 0, t);
    assert.equal(sides.flat().length, t === 0 || t === 1 ? 1 : 2);
  }
});
test('bounded endpoint snaps respect mode, level, kind and identity', () => {
  const source = line([0, 5], [-50, 30]), before = structuredClone(source);
  const target = { ...eastWest, level: 0, kind: 'street' };
  for (const opts of [{ radius: 4.99 }, { level: 1 }, { kind: 'rail' }, { sourceId: 'EW' }])
    assert.deepEqual(snapEndpoints(source, [target], opts).snaps, [null, null]);
  const result = snapEndpoints(source, [target], { radius: 5, mode: 'endpoints' });
  assert.deepEqual(source, before);
  assert.equal(result.snaps[0].endpoint, 'start');
  assert.equal(result.snaps[1], null);
  assert.deepEqual(result.cubics[0][0], [0, 0]);
  const tee = line([50, 5], [50, 75]);
  assert.equal(snapEndpoints(tee, [target], { mode: 'endpoints' }).snaps[0], null);
  assert.equal(snapEndpoints(tee, [target], { mode: 'interior' }).snaps[0].id, 'EW');
  const short = snapEndpoints(line([0, 2], [0, 5]), [target]);
  assert.equal(short.snaps.filter(Boolean).length, 1);
  assert.ok(measureChain(short.cubics) > 2);
});
test('snapping guards short segments against reversal and keeps closed rings intact', () => {
  const source = [...line([0, 0], [4, 0]), ...line([4, 0], [4, 30])];
  const past = { id: 'past', cubics: line([7, 0], [7, -20]) };
  assert.deepEqual(snapEndpoints(source, [past]).snaps, [null, null]);
  const near = { id: 'near', cubics: line([3.6, 0], [3.6, -20]) };
  const { cubics } = snapEndpoints(source, [near]);
  const xs = cubics[0].map(p => p[0]);
  assert.equal(xs[0], 3.6);
  assert.deepEqual(xs, xs.slice().sort((a, b) => a - b));
  const ring = fitStroke([[0, 0], [4, 0], [4, 30], [0, 30]], { closed: true });
  const result = snapEndpoints(ring, [past]);
  assert.deepEqual(result.cubics, ring);
  assert.deepEqual(result.snaps, [null, null]);
});
test('two tees on the same cubic produce three connected replacement chains with stable orientation', () => {
  const before = structuredClone(trunk);
  const c = line(pointOnCubic(arch, 0.78), pointOnCubic(arch, 0.25));
  const proposal = snapAndSplit(c, [trunk], { radius: 0.5 });
  assert.deepEqual(trunk, before);
  assert.equal(proposal.splits.length, 1);
  const [{ id, chains }] = proposal.splits;
  assert.equal(id, 'main');
  assert.equal(chains.length, 3);
  assert.deepEqual(chains[0][0][3], proposal.cubics[0][3]);
  assert.deepEqual(chains[1][0][3], proposal.cubics[0][0]);
  near(measureChain(chains.flat()), 200, 0.002);
  assert.deepEqual(chains[0][0][3], chains[1][0][0]);
  assert.deepEqual(chains[1][0][3], chains[2][0][0]);
  const atKnot = snapAndSplit(line([22, 0], [120, 100]), [{ id: 0, cubics: [...line([0, 0], [22, 0]), ...line([22, 0], [22, 20])] }]);
  assert.deepEqual(atKnot.splits[0].chains.map(a => a.length), [1, 1]);
});
test('ground, bridge and tunnel route analysis respect the intended crossing type', () => {
  const opts = { step: 2, maxGrade: 1, elevation: x => 180 - 0.02 * x, water: x => x >= 30 && x < 70 ? 3 : 0 };
  const route = analyzeRoute(eastWest.cubics, opts);
  assert.deepEqual(codes(route), ['water', 'grade']);
  near(route.maxGrade, 2);
  near(route.length, 100);
  near(route.profile[1].grade, -2);
  near(route.waterLength, 40);
  for (const mode of ['bridge', 'tunnel']) {
    const s = analyzeRoute(eastWest.cubics, { ...opts, mode });
    near(s.maxGroundGrade, 2);
    assert.equal(s.maxGrade, null);
    assert.deepEqual(codes(s), []);
    const design = analyzeRoute(eastWest.cubics, { ...opts, mode, designHeight: (x, y, s) => 196 + 0.005 * s });
    assert.deepEqual(codes(design), []);
    near(design.maxGrade, 0.5);
  }
  const low = analyzeRoute(eastWest.cubics, { ...opts, mode: 'bridge', designHeight: () => 185, minClearance: 4 });
  assert.deepEqual(codes(low), ['clearance']);
});
test('missing data remains unknown and does not create false zero crossings', () => {
  const report = analyzeRoute(eastWest.cubics, { step: 10, elevation: x => x === 50 ? null : 184, water: () => NaN });
  assert.deepEqual(codes(report), ['missing-elevation', 'missing-water']);
  assert.equal(report.profile[5].grade, null);
  assert.equal(report.profile[6].grade, null);
  assert.equal(report.maxGrade, 0);
  assert.equal(analyzeRoute([]).length, 0);
  assert.equal(analyzeRoute([arch]).maxGrade, null);
});
test('a wet cell mask can flag a crossing but cannot supply bridge clearance', () => {
  const opts = { water: x => x < 42.5, elevation: () => 180, designHeight: () => 182 };
  const route = analyzeRoute(eastWest.cubics, opts);
  near(route.waterLength, 42.5);
  assert.deepEqual(codes(route), ['water']);
  const bridge = analyzeRoute(eastWest.cubics, { ...opts, mode: 'bridge', minClearance: 10 });
  assert.deepEqual(codes(bridge), ['missing-depth']);
  assert.equal(bridge.profile[0].water, null);
  assert.equal(bridge.profile[0].wet, true);
  assert.equal(bridge.profile[0].clearance, undefined);
});
test('saved design uses continuous derivatives to catch a crest despite a zero net grade', () => {
  const crest = [[0, 0, 180], [100 / 3, 0, 182], [200 / 3, 0, 182], [100, 0, 180]];
  const r = analyzeDesign([crest]);
  near(r.length, 100);
  near(r.netGrade, 0);
  near(r.maxGrade, 6);
  near(r.profile.at(-1).grade, -6);
  near(r.profile.find(p => p.t === 0.5).height, 181.5);
  assert.equal(r.minRadius, null);
  assert.deepEqual(codes(r), ['grade']);
  const descending = crest.map(([x, y]) => [x, y, 184 - x / 100]);
  const s = analyzeDesign([descending]);
  near(s.netGrade, -1);
  near(s.maxGrade, 1);
  assert.deepEqual(codes(s), []);
});
test('curve radius, hard corners and distinct incoming and outgoing grades', () => {
  const arch3 = arch.map(p => [...p, 0]);
  const report = analyzeDesign([arch3], { minRadius: 50 });
  near(report.minRadius, 37.5);
  near(report.length, 200, 0.002);
  near(report.maxGrade, 0);
  assert.deepEqual(codes(report), ['radius']);
  const joint = analyzeDesign([arch3, line([100, 0], [200, 0])[0].map(([x, y]) => [x, y, (x - 100) / 50])], { minRadius: 20 });
  assert.equal(joint.minRadius, 0);
  const outgoing = joint.profile.findIndex(p => p.index === 1);
  near(joint.profile[outgoing - 1].distance, joint.profile[outgoing].distance);
  near(joint.profile[outgoing - 1].grade, 0);
  near(joint.profile[outgoing].grade, 2);
  assert.deepEqual(codes(joint), ['grade', 'radius']);
});
test('design inputs require connected 3D geometry with finite horizontal run', () => {
  const flat = arch.map(p => [...p, 0]);
  assert.throws(() => analyzeDesign([arch]));
  assert.throws(() => analyzeDesign([flat.slice(1)]));
  assert.throws(() => analyzeDesign([flat, flat.slice().reverse().map(([x, y]) => [x, y, 1])]));
  assert.throws(() => analyzeDesign([Array.from({ length: 4 }, (_, i) => [0, 0, i])]));
  assert.throws(() => analyzeDesign([flat], { step: 0.00001 }));
  assert.throws(() => analyzeDesign([flat], { minRadius: -1 }));
  assert.deepEqual(analyzeDesign([]), {length: 0, minRadius: null, netGrade: null, maxGrade: null, issues: [], profile: []});
});
test('topology checks distinguish unwelded tees, near misses and intentional ends', () => {
  const route = { id: 'branch', cubics: line([40, 0], [40, 60]) };
  const gap = { id: 'short', cubics: line([80, 3], [80, 80]) };
  const bridge = { id: 'upper', level: 1, cubics: line([58, 1], [58, 40]) };
  const report = auditNetwork([{ ...eastWest, level: 0 }, route, gap, bridge]);
  assert.deepEqual(report.map(i => [i.id, i.code]), [['branch', 'tee'], ['short', 'gap']]);
  const split = snapAndSplit(route.cubics, [eastWest]).splits[0].chains;
  assert.deepEqual(auditNetwork([route, ...split.map((cubics, id) => ({ id, cubics }))]), []);
  assert.deepEqual(auditNetwork([{ ...route, openEnds: ['start'] }], { reportOpen: true }).map(i => i.endpoint), ['end']);
  assert.throws(() => auditNetwork([route, route]));
});
