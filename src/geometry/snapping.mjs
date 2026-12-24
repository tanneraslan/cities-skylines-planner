import { EPS, checkPoint, checkChain, copyCurve, distance, evaluate, nonnegative, subdivide } from './curves.mjs';

function polynomial(c, t) {
  let y = 0;
  for (let i = c.length - 1; i >= 0; i--) y = y * t + c[i];
  return y;
}

// Critical points partition [0, 1] into monotone intervals. This catches a
// double root and works even for a closed cubic with multiple nearby minima.
function roots01(c) {
  const scale = Math.max(...c.map(Math.abs));
  if (scale === 0) return [];
  c = c.map(x => x / scale);
  while (c.length > 1 && Math.abs(c.at(-1)) < 1e-14) c.pop();
  if (c.length === 1) return [];
  if (c.length === 2) {
    const t = -c[0] / c[1];
    return t > 0 && t < 1 ? [t] : [];
  }
  const critical = [0, ...roots01(c.slice(1).map((v, i) => v * (i + 1))), 1];
  const answer = [];
  for (let i = 1; i < critical.length; i++) {
    let lo = critical[i - 1], hi = critical[i];
    const a = polynomial(c, lo), b = polynomial(c, hi);
    if (lo > 0 && Math.abs(a) < 1e-11) answer.push(lo);
    if (a * b >= 0) continue;
    for (let j = 0; j < 48; j++) {
      const mid = (lo + hi) / 2;
      if (a * polynomial(c, mid) > 0) lo = mid;
      else hi = mid;
    }
    answer.push((lo + hi) / 2);
  }
  return answer;
}
function candidates(curve, point) {
  // dot(B(t) - point, B'(t)) == 0 gives the stationary distances.
  const coeffs = [0, 0, 0, 0, 0, 0];
  for (let i = 0; i < 2; i++) {
    const a = curve[0][i] - point[i], b = 3 * (curve[1][i] - curve[0][i]);
    const c = 3 * (curve[2][i] - curve[1][i]) - b, d = curve[3][i] - curve[0][i] - b - c;
    coeffs[0] += a * b;
    coeffs[1] += b * b + 2 * a * c;
    coeffs[2] += 3 * (a * d + b * c);
    coeffs[3] += 4 * b * d + 2 * c * c;
    coeffs[4] += 5 * c * d;
    coeffs[5] += 3 * d * d;
  }
  return roots01(coeffs);
}
function endpointName(chain, i, t) {
  return i === 0 && t === 0 ? 'start' : (i === chain.length - 1 && t === 1 ? 'end' : null);
}
function nearest(chain, point, radius, mode) {
  let best = null;
  const consider = (index, t) => {
    const endpoint = endpointName(chain, index, t);
    if (mode === 'interior' && endpoint) return;
    const p = evaluate(chain[index], t), d = distance(point, p);
    if (d > radius) return;
    if (!best || d < best.distance - EPS || (endpoint && !best.endpoint && d <= best.distance + EPS))
      best = { point: p, distance: d, index, t, endpoint };
  };
  if (!chain.length) return best;
  consider(0, 0);
  consider(chain.length - 1, 1);
  if (mode === 'endpoints') return best;
  for (let i = 0; i < chain.length; i++) {
    const c = chain[i], cutoff = best?.distance ?? radius;
    const [x, y] = point;
    if (c.every(p => p[0] < x - cutoff) || c.every(p => p[0] > x + cutoff) ||
      c.every(p => p[1] < y - cutoff) || c.every(p => p[1] > y + cutoff)) continue;
    if (i) consider(i, 0);
    for (const t of candidates(c, point)) consider(i, t);
  }
  return best;
}
export function nearestOnChain(chain, point) {
  checkChain(chain);
  checkPoint(point);
  return nearest(chain, point, Infinity, 'both');
}
export function compatible(a, b) {
  return (a.kind == null || b.kind == null || a.kind === b.kind) &&
    (a.level == null || b.level == null || a.level === b.level);
}
function prefer(best, hit) {
  return !best || hit.distance < best.distance - EPS ||
    (hit.distance <= best.distance + EPS && hit.endpoint && !best.endpoint);
}
function dotFrom(origin, a, b) {
  return (a[0] - origin[0]) * (b[0] - origin[0]) + (a[1] - origin[1]) * (b[1] - origin[1]);
}
function matches(chain, targets, options) {
  const { radius = 12, mode = 'both', sourceId } = options;
  nonnegative(radius, 'radius');
  if (!['both', 'endpoints', 'interior'].includes(mode)) throw new RangeError('Invalid snap mode');
  const snaps = [null, null];
  const points = [chain[0][0], chain.at(-1)[3]];
  const adjacent = [chain[0][3], chain.at(-1)[0]];
  for (const target of targets) {
    if (!compatible(options, target) || (sourceId != null && sourceId === target.id)) continue;
    checkChain(target.cubics);
    for (let j = 0; j < 2; j++) {
      if (options.openEnds?.includes(j ? 'end' : 'start')) continue;
      const hit = nearest(target.cubics, points[j], radius, mode);
      if (hit && target.allows && !target.allows(hit)) continue;
      // Never pull the end through its own adjacent knot.
      if (hit && distance(points[j], adjacent[j]) > EPS &&
          dotFrom(adjacent[j], points[j], hit.point) <= 0) continue;
      if (hit && prefer(snaps[j], hit)) snaps[j] = { id: target.id, ...hit };
    }
  }
  // Never turn an open stroke into a zero-length route by snapping both ends
  // onto the same node. Intentionally closed strokes keep their shared seam.
  if (distance(...points) <= EPS) {
    if (!snaps[0] || !snaps[1] || distance(snaps[0].point, snaps[1].point) > EPS)
      return [null, null];
  } else if (snaps[0] && snaps[1]) {
    const [a, b] = points, p = snaps[0].point, q = snaps[1].point;
    if (distance(p, q) < EPS || (chain.length === 1 &&
        (q[0] - p[0]) * (b[0] - a[0]) + (q[1] - p[1]) * (b[1] - a[1]) <= 0))
      snaps[snaps[0].distance <= snaps[1].distance ? 1 : 0] = null;
  }
  return snaps;
}
function protectHandles(old, changed) {
  // Only constrain an originally forward-moving piece. Intentional loops
  // and hand-shaped reverse controls are left alone.
  const projection = (c, i) => dotFrom(c[0], c[3], c[i]);
  const forward = c => projection(c, 1) >= 0 && projection(c, 1) <= projection(c, 2) &&
    projection(c, 2) <= projection(c, 3);
  if (!forward(old) || forward(changed)) return;
  const [a, b, c, d] = changed, len = distance(a, d);
  if (len < EPS) return;
  for (const [anchor, handle, index, other] of [[a, b, 1, d], [d, c, 2, a]]) {
    if (dotFrom(anchor, handle, other) < 0) {
      changed[index] = anchor.map((v, k) => v + (other[k] - v) / 3);
    } else if (distance(anchor, handle) > len / 2) {
      const ratio = len / (2 * distance(anchor, handle));
      changed[index] = anchor.map((v, k) => v + ratio * (handle[k] - v));
    }
  }
}
function moveEndpoint(chain, point, isStart) {
  const c = isStart ? chain[0] : chain.at(-1), i = isStart ? 0 : 3, k = isStart ? 1 : 2;
  const dx = point[0] - c[i][0], dy = point[1] - c[i][1];
  c[k] = [c[k][0] + dx, c[k][1] + dy];
  c[i] = point.slice();
}
export function snapEndpoints(cubics, targets, options = {}) {
  checkChain(cubics);
  const out = cubics.map(copyCurve);
  if (!out.length) return { cubics: out, snaps: [null, null] };
  const snaps = matches(cubics, targets, options);
  if (snaps[0]) moveEndpoint(out, snaps[0].point, true);
  if (snaps[1]) moveEndpoint(out, snaps[1].point, false);
  if (snaps[0]) protectHandles(cubics[0], out[0]);
  if (snaps[1]) protectHandles(cubics.at(-1), out.at(-1));
  return { cubics: out, snaps };
}

function splitAt(chain, hits) {
  const pieces = [];
  let current = [];
  for (let i = 0; i < chain.length; i++) {
    let curve = copyCurve(chain[i]), prior = 0;
    const local = hits.filter(h => h.index === i).sort((a, b) => a.t - b.t);
    for (const { t, point } of local) {
      if (t > prior) {
        const [left, right] = subdivide(curve, (t - prior) / (1 - prior));
        left[3] = point.slice();
        right[0] = point.slice();
        current.push(left);
        curve = right;
      }
      if (current.length) pieces.push(current);
      current = [];
      prior = t;
    }
    if (prior < 1) current.push(curve);
  }
  if (current.length) pieces.push(current);
  return pieces;
}

// Return replacement suggestions. A caller may use a virtual junction on a
// read-only source. This function never edits a target or allocates its IDs.
export function snapAndSplit(cubics, targets, options = {}) {
  const lookup = new Map();
  for (const target of targets) {
    if (target.id == null || lookup.has(target.id)) throw new TypeError('Splits need unique target IDs');
    lookup.set(target.id, target.cubics);
  }
  const result = snapEndpoints(cubics, targets, options), tees = new Map();
  for (const hit of result.snaps) {
    if (!hit || hit.endpoint) continue;
    if (!tees.has(hit.id)) tees.set(hit.id, []);
    tees.get(hit.id).push(hit);
  }
  const splits = [];
  for (const [id, hits] of tees) splits.push({ id, chains: splitAt(lookup.get(id), hits) });
  return { ...result, splits };
}
