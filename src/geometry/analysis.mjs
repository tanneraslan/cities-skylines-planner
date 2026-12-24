import { checkChain, distance, EPS, evaluate, nonnegative, stations, subdivide } from './curves.mjs';
import { compatible, nearestOnChain } from './snapping.mjs';

function reading(value) {
  return Number.isFinite(value) ? value : null;
}

// Always return the measured terrain. Only diagnose a deck or tunnel grade
// when a separate design profile is available above or below the ground.
export function analyzeRoute(cubics, options = {}) {
  const { elevation, water, designHeight, step = 5, mode = 'ground', maxGrade = 1,
    waterThreshold = 0.1, minClearance = 0 } = options;
  if (!['ground', 'tunnel', 'bridge'].includes(mode)) throw new RangeError('Invalid route mode');
  for (const [name, v] of Object.entries({ maxGrade, waterThreshold, minClearance })) nonnegative(v, name);
  const profile = [], issues = [];
  let waterLength = 0, peakGrade = null, peakGroundGrade = null, peak = null;
  let firstWet = null, missingElevation = null, missingWater = null, missingDesign = null, low = null, unknownDepth = null;
  for (const { point, distance: s, index } of stations(cubics, step)) {
    const [x, y] = point;
    const ground = reading(elevation?.(x, y));
    const waterSample = water?.(x, y);
    const depth = Number.isFinite(waterSample) ? Math.max(waterSample, 0) : null;
    const wet = typeof waterSample === 'boolean' ? waterSample : depth == null ? null : depth > waterThreshold;
    const height = designHeight ? reading(designHeight(x, y, s)) : mode === 'ground' ? ground : null;
    const current = { point, distance: s, index, elevation: ground, water: depth, wet, height, grade: null, groundGrade: null };
    const prior = profile.at(-1);
    if (ground == null && elevation) missingElevation ??= current;
    if (wet == null && water) missingWater ??= current;
    if (height == null && designHeight) missingDesign ??= current;
    if (wet) firstWet ??= current;
    if (mode === 'bridge' && height != null && ground != null && wet) {
      if (depth == null) unknownDepth ??= current;
      else {
        current.clearance = height - ground - depth;
        if (current.clearance < minClearance && (!low || current.clearance < low.clearance)) low = current;
      }
    }
    if (prior) {
      const ds = s - prior.distance;
      if (wet != null && prior.wet != null)
        waterLength += ds * (Number(wet) + Number(prior.wet)) / 2;
      if (ground != null && prior.elevation != null) {
        current.groundGrade = 100 * (ground - prior.elevation) / ds;
        peakGroundGrade = Math.max(peakGroundGrade ?? 0, Math.abs(current.groundGrade));
      }
      if (height != null && prior.height != null) {
        current.grade = 100 * (height - prior.height) / ds;
        if (!peak || Math.abs(current.grade) > peakGrade) {
          peakGrade = Math.abs(current.grade);
          peak = current;
        }
      }
    }
    profile.push(current);
  }
  function flag(code, sample, message) {
    issues.push({ code, message, point: sample.point.slice(), distance: sample.distance, index: sample.index });
  }
  if (missingElevation) flag('missing-elevation', missingElevation, 'Ground elevation is unavailable for part of this route.');
  if (missingWater) flag('missing-water', missingWater, 'Water depth is unavailable for part of this route.');
  if (missingDesign) flag('missing-design', missingDesign, 'Design height is unavailable for part of this route.');
  if (unknownDepth) flag('missing-depth', unknownDepth, 'Bridge clearance requires water depth in metres.');
  if (firstWet && mode === 'ground')
    flag('water', firstWet, 'Ground route crosses about ' + Math.round(waterLength) + ' m of water. Review the crossing.');
  if (peak && peakGrade > maxGrade + EPS)
    flag('grade', peak, 'Peak sampled ' + (designHeight ? 'design' : 'ground') + ' grade of ' + peakGrade.toFixed(2) + '% exceeds ' + maxGrade + '%.');
  if (low) flag('clearance', low, 'Lowest route height over water is ' + low.clearance.toFixed(1) + ' m. Review bridge clearance.');
  return { length: profile.at(-1)?.distance ?? 0, maxGrade: peakGrade, maxGroundGrade: peakGroundGrade, waterLength, issues, profile };
}

// Audit endpoints without autojoining crossings. A node is a route end, not a
// drawing handle. Endpoints landing on another edge need an explicit tee.
export function auditNetwork(routes, { radius = 12, epsilon = 0.05, reportOpen = false } = {}) {
  nonnegative(radius, 'radius');
  nonnegative(epsilon, 'epsilon');
  if (epsilon > radius) throw new RangeError('epsilon must not exceed radius');
  const ids = new Set(), issues = [], valid = [];
  for (const r of routes) {
    if (r.id == null || ids.has(r.id)) throw new TypeError('Network features need unique IDs');
    ids.add(r.id);
    checkChain(r.cubics);
    if (!r.cubics.length || r.cubics.every(c => c.every(p => distance(p, c[0]) <= EPS))) {
      issues.push({ id: r.id, code: 'empty', message: 'The route has no usable length.' });
      continue;
    }
    const low = [Infinity, Infinity], high = [-Infinity, -Infinity];
    for (const c of r.cubics) for (const p of c) for (let k = 0; k < 2; k++) {
      low[k] = Math.min(low[k], p[k]);
      high[k] = Math.max(high[k], p[k]);
    }
    valid.push({ ...r, low, high });
  }
  for (const r of valid) {
    const start = r.cubics[0][0], end = r.cubics.at(-1)[3];
    if (distance(start, end) <= epsilon) continue;
    for (const [endpoint, p] of [['start', start], ['end', end]]) {
      const stub = r.openEnds?.includes(endpoint);
      let hit = null, joined = false;
      for (const t of valid) {
        if (t.id === r.id || !compatible(r, t) ||
            p.some((v, k) => v < t.low[k] - radius || v > t.high[k] + radius)) continue;
        const nearest = nearestOnChain(t.cubics, p);
        if (t.allows && !t.allows(nearest)) continue;
        if (nearest.distance > radius) continue;
        if (nearest.endpoint && nearest.distance <= epsilon) { joined = true; break; }
        if (!hit || nearest.distance < hit.distance) hit = { ...nearest, id: t.id };
      }
      const issue = { id: r.id, endpoint, point: p.slice() };
      if (stub && (joined || hit && hit.distance <= epsilon))
        issues.push({ ...issue, code: 'stub-contact', message: 'Intentional stub touches another alignment. Inspect the junction.' });
      if (joined || stub) continue;
      if (!hit) {
        if (reportOpen) issues.push({ ...issue, code: 'open', message: 'This end is unconnected.' });
        continue;
      }
      if (hit.distance <= epsilon)
        issues.push({ ...issue, code: 'tee', hit, message: 'Endpoint lies on an unsplit route. Confirm a junction.' });
      else
        issues.push({ ...issue, code: 'gap', hit, message: 'Possible gap of ' + hit.distance.toFixed(2) + ' m to a compatible route.' });
    }
  }
  return issues;
}

// The third coordinate is the planned grade line or the saved deck, never a
// terrain sample. Sample both sides of joins so a change of grade remains visible.
export function analyzeDesign(cubics3d, { step = 5, maxGrade = 1, minRadius = 0 } = {}) {
  if (!(step > 0 && Number.isFinite(step))) throw new RangeError('step must be finite and positive');
  nonnegative(maxGrade, 'maxGrade');
  nonnegative(minRadius, 'minRadius');
  const chain = cubics3d.map((curve, i) => {
    if (!Array.isArray(curve) || curve.length !== 4) throw new TypeError('A cubic needs four control points');
    for (const p of curve) {
      if (!Array.isArray(p) || p.length !== 3 || !p.every(Number.isFinite))
        throw new TypeError('Expected [east, south, height] controls in metres');
    }
    if (i && Math.abs(curve[0][2] - cubics3d[i - 1][3][2]) > 0.001)
      throw new RangeError('Design height is discontinuous at a join');
    return curve.map(p => p.slice(0, 2));
  });
  checkChain(chain);
  let length = 0, steep = null, tight = null, lastTangent = null;
  const issues = [], profile = [];
  for (let i = 0; i < chain.length; i++) {
    const [a, b, c, d] = cubics3d[i];
    const velocity = a.map((x, k) => [3 * (b[k] - x), 3 * (c[k] - b[k]), 3 * (d[k] - c[k])]);
    const sample = t => {
      const u = 1 - t;
      const point = evaluate(chain[i], t);
      const height = a[2] * u ** 3 + 3 * u * t * (u * b[2] + t * c[2]) + d[2] * t ** 3;
      const [dx, dy, dh] = velocity.map(([p, q, r]) => p * u * u + 2 * q * u * t + r * t * t);
      const [ax, ay] = velocity.map(([p, q, r]) => 2 * ((q - p) * u + (r - q) * t));
      const speed = Math.hypot(dx, dy), cross = Math.abs(dx * ay - dy * ax);
      if (t > 0) length += distance(point, profile.at(-1).point);
      const grade = speed <= EPS ? null : 100 * dh / speed;
      let radius = speed <= EPS || cross < 1e-12 * speed * speed ? null : speed ** 3 / cross;
      // A hard change of heading between pieces has no transition radius.
      if (t === 0 && lastTangent && speed > EPS &&
          (dx * lastTangent[0] + dy * lastTangent[1]) / speed < 1 - 1e-8) radius = 0;
      if (t === 1) lastTangent = speed > EPS ? [dx / speed, dy / speed] : null;
      const row = { point, height, grade, radius, index: i, t, distance: length };
      if (grade != null && (!steep || Math.abs(grade) > Math.abs(steep.grade))) steep = row;
      if (radius != null && (!tight || radius < tight.radius)) tight = row;
      if (speed <= EPS && Math.abs(dh) > EPS)
        throw new RangeError('A vertical design section cannot have a finite grade');
      if (profile.length >= 1000000) throw new RangeError('Too many design samples. Increase step.');
      profile.push(row);
    };
    function walk(curve, start, end, depth) {
      const [p, q, r, s] = curve;
      const bound = distance(p, q) + distance(q, r) + distance(r, s);
      if (bound <= EPS && depth === 0) throw new RangeError('Each design curve needs horizontal extent');
      if (depth === 0 && distance(p, s) / step + profile.length > 1000000)
        throw new RangeError('Too many design samples. Increase step.');
      if (bound > step * (2 ** (24 - depth)) * 3) throw new RangeError('Design step is too small');
      if (depth < 24 && (depth < 4 || bound > step || bound - distance(p, s) > 1e-5 * bound)) {
        const [left, right] = subdivide(curve, 0.5), mid = (start + end) / 2;
        walk(left, start, mid, depth + 1);
        walk(right, mid, end, depth + 1);
      } else sample(end);
    }
    sample(0);
    walk(chain[i], 0, 1, 0);
  }
  const peak = steep ? Math.abs(steep.grade) : null;
  const flag = (code, s, message) => issues.push({ code, index: s.index, point: s.point.slice(), distance: s.distance, message });
  if (peak != null && peak > maxGrade + EPS)
    flag('grade', steep, 'Peak sampled design grade of ' + peak.toFixed(2) + '% exceeds ' + maxGrade + '%.');
  if (tight && tight.radius + EPS < minRadius)
    flag('radius', tight, 'Tightest sampled radius of ' + tight.radius.toFixed(1) + ' m is below ' + minRadius + ' m.');
  const netGrade = length > EPS ? 100 * (profile.at(-1).height - profile[0].height) / length : null;
  return { length, netGrade, maxGrade: peak, minRadius: tight?.radius ?? null, issues, profile };
}
