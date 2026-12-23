import assert from 'node:assert/strict';
import test from 'node:test';
import { attachRoutePaths, elements, subcurve } from './routepaths.mjs';

const u = n => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const f = n => { const b = Buffer.alloc(4); b.writeFloatLE(n); return b; };
const cat = (...b) => Buffer.concat(b);
const row = (...items) => cat(u(items.length), ...items);
const b = (...bytes) => Buffer.from(bytes);

test('variable-size route records preserve literal, fractional, and reverse travel', () => {
  const bytes = cat(row(cat(u(25), b(0x12), f(0.75), b(2)), cat(u(26), b(1, 0)),
    cat(u(27), b(0x20), f(0.5), b(0))), row());
  assert.deepEqual(elements(bytes, 2), [[
    { lane: 25, start: 0.75, end: 1 }, { lane: 26, start: 1, end: 0 }, { lane: 27, start: 0, end: 0.5 },
  ], []]);
  assert.throws(() => elements(bytes, 1));
  assert.throws(() => elements(bytes.subarray(0, -1), 2));
  assert.throws(() => elements(bytes, 2, 2));
  assert.throws(() => elements(row(cat(u(25), b(0x13, 2))), 1));
  assert.throws(() => elements(row(cat(u(25), b(0x12), f(NaN), b(2))), 1));
  assert.throws(() => elements(row(cat(u(25), b(0x12), f(1.1), b(2))), 1));
});

function at(p, t) {
  let pts = [0, 3, 6, 9].map(i => p.slice(i, i + 3));
  while (pts.length > 1) pts = pts.slice(1).map((q, k) => q.map((v, j) => t * v + (1 - t) * pts[k][j]));
  return pts[0];
}

test('subcurves use exact oriented XYZ cubic sections', () => {
  const p = [8, 4, -7, -1, 3, 90, 25, 3, 32, 109, 56, -50];
  for (const [a, z] of [[0, 1], [1, 0], [0.2, 0.87], [0.25, 0.1]]) {
    const section = subcurve(p, a, z);
    for (const t of [0, 0.13, 0.5, 0.9, 1]) {
      const expected = at(p, a + (z - a) * t);
      assert.ok(at(section, t).every((v, i) => Math.abs(v - expected[i]) < 1e-10));
    }
  }
});

function fixture() {
  const lines = new Map([[6, { waypoints: [{ pos: [0, 4, 0] }, { pos: [6, 4, 0] }] }]]);
  // Rows appear in reverse route order. The trajectory goes out and back on
  // lane 0, with both direction and curve trimming determined by the save.
  const parts = {
    'Game.Common.Owner': cat(u(6), u(6)),
    'Game.Routes.Segment': cat(u(1), u(0)),
    'Game.Routes.PathTargets': cat(u(0), u(0), f(1), f(0.25), u(0), u(0), f(0.25), f(1)),
    'Game.Pathfind.PathElement': cat(row(cat(u(0), b(0x21), f(0.25), b(2))),
      row(cat(u(0), b(0x12), f(0.25), b(2)))),
    'Game.Net.Curve': cat(...[0, 0, 0, 2, 0, 0, 4, 0, 0, 6, 0, 0].map(f)),
  };
  const ars = [
    { base: 0, count: 1, types: new Set(['Game.Net.Lane', 'Game.Net.Curve']) },
    { base: 1, count: 2, types: new Set(Object.keys(parts).slice(0, 4)) },
  ];
  const read = () => Object.assign(key => parts[key], { raw: key => parts[key] });
  return { parts, ars, run() {
    attachRoutePaths(lines, ars, read);
    return lines.get(6);
  } };
}

test('complete lanes are ordered by segment with loop closure, independent of stop offsets', () => {
  const result = fixture().run();
  assert.deepEqual(result.path.map(s => [s.from, s.to]), [[0, 1], [1, 0]]);
  const [out, back] = result.path.map(s => s.cubics[0]);
  assert.equal(out[0], 1.5);
  assert.equal(out[9], 6);
  assert.equal(back[0], 6);
  assert.equal(back[9], 1.5);
  assert.deepEqual(result.waypoints[0].pos, [0, 4, 0]);
});

test('incomplete lines retain waypoints and never expose a partial lane chain', () => {
  for (const [reason, change] of [
    ['missing-lane', ({ ars }) => ars[0].types.delete('Game.Net.Lane')],
    ['missing-segments', ({ ars }) => ars[1].types.delete('Game.Routes.PathTargets')],
    ['duplicate-segment', ({ parts }) => parts['Game.Routes.Segment'].writeUInt32LE(0)],
    ['unverified-targets', ({ parts }) => parts['Game.Routes.PathTargets'].writeUInt32LE(9)],
    ['unsupported-path-buffer', ({ parts }) => parts['Game.Pathfind.PathElement'].writeUInt32LE(10000)],
    ['missing-path-elements', ({ parts }) => { parts['Game.Pathfind.PathElement'] = cat(row(), row()); }],
    ['open-loop', ({ parts }) => {
      parts['Game.Routes.PathTargets'].writeFloatLE(0.5, 12);
      parts['Game.Pathfind.PathElement'].writeFloatLE(0.5, 9);
    }],
  ]) {
    const input = fixture();
    change(input);
    const result = input.run();
    assert.equal(result.path, undefined);
    assert.equal(result.pathReason, reason);
    assert.equal(result.waypoints.length, 2);
  }
});
