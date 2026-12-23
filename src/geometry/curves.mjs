// Horizontal coordinates in metres. Y points south (-gameZ). Heights live outside XY.
export const EPS = 1e-7;
export const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const lerp = (a, b, t) => [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
export const copyCurve = c => c.map(p => p.slice());
export function checkPoint(p) {
  if (!Array.isArray(p) || p.length !== 2 || !p.every(Number.isFinite))
    throw new TypeError('Expected a finite horizontal [x, y] point');
}
export function checkCurve(c) {
  if (!Array.isArray(c) || c.length !== 4) throw new TypeError('A cubic needs four control points');
  c.forEach(checkPoint);
}
export function checkChain(chain) {
  if (!Array.isArray(chain)) throw new TypeError('Expected an array of cubics');
  for (let i = 0; i < chain.length; i++) {
    checkCurve(chain[i]);
    // The plan import contract treats sub-millimetre rounding as a shared knot.
    if (i && distance(chain[i - 1][3], chain[i][0]) > 0.001)
      throw new RangeError('Disconnected cubics must be separate chains');
  }
}
export function nonnegative(value, name) {
  if (!Number.isFinite(value) || value < 0) throw new RangeError(name + ' must be finite and nonnegative');
}
function checkT(t) {
  if (!Number.isFinite(t) || t < 0 || t > 1) throw new RangeError('Curve parameter must lie in [0, 1]');
}
export function evaluate([a, b, c, d], t) {
  if (t === 0) return a.slice();
  if (t === 1) return d.slice();
  const v = 1 - t, w = v * v * v, x = 3 * v * v * t, y = 3 * v * t * t, z = t * t * t;
  return [w * a[0] + x * b[0] + y * c[0] + z * d[0], w * a[1] + x * b[1] + y * c[1] + z * d[1]];
}
export function pointOnCubic(c, t) {
  checkCurve(c);
  checkT(t);
  return evaluate(c, t);
}
export function subdivide([a, b, c, d], t) {
  const ab = lerp(a, b, t), bc = lerp(b, c, t), cd = lerp(c, d, t);
  const abc = lerp(ab, bc, t), bcd = lerp(bc, cd, t);
  const split = lerp(abc, bcd, t);
  return [[a.slice(), ab, abc, split], [split.slice(), bcd, cd, d.slice()]];
}
export function splitCubic(c, t) {
  checkCurve(c);
  checkT(t);
  return subdivide(c, t);
}
export function splitChain(chain, index, t) {
  checkChain(chain);
  if (!Number.isInteger(index) || index < 0 || index >= chain.length) throw new RangeError('Invalid curve index');
  checkT(t);
  const left = chain.slice(0, index).map(copyCurve), right = chain.slice(index + 1).map(copyCurve);
  const [a, b] = subdivide(chain[index], t);
  if (t > 0) left.push(a);
  if (t < 1) right.unshift(b);
  return [left, right];
}

function segmentDistance(p, a, b) {
  const x = b[0] - a[0], y = b[1] - a[1], len2 = x * x + y * y;
  if (!len2) return distance(p, a);
  const t = ((p[0] - a[0]) * x + (p[1] - a[1]) * y) / len2;
  return distance(p, lerp(a, b, Math.max(0, Math.min(1, t))));
}
function direction(a, b) {
  const len = distance(a, b);
  return len <= EPS ? [0, 0] : [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
}

// Douglas–Peucker with two extra protected vertices on a ring. An explicit stack
// avoids recursive overflow from dense or highly irregular pointer traces.
function simplify(points, budget, closed) {
  const last = points.length - 1;
  const anchors = [0, last];
  if (closed) {
    let far = 0, wide = 0;
    for (let i = 1; i < last; i++)
      if (distance(points[0], points[i]) > distance(points[0], points[far])) far = i;
    const axis = direction(points[0], points[far]);
    const width = i => Math.abs((points[i][0] - points[0][0]) * axis[1] -
      (points[i][1] - points[0][1]) * axis[0]);
    for (let i = 1; i < last; i++) if (width(i) > width(wide)) wide = i;
    if (width(wide) <= EPS) return [];
    anchors.splice(1, 0, Math.min(far, wide), Math.max(far, wide));
  }
  const keep = new Set(anchors), work = [];
  for (let i = 1; i < anchors.length; i++) work.push([anchors[i - 1], anchors[i]]);
  while (work.length) {
    const [a, b] = work.pop();
    let cut = -1, max = Math.max(EPS, budget);
    for (let i = a + 1; i < b; i++) {
      const d = segmentDistance(points[i], points[a], points[b]);
      if (d > max) { max = d; cut = i; }
    }
    if (cut >= 0) {
      keep.add(cut);
      work.push([a, cut], [cut, b]);
    }
  }
  return points.filter((_, i) => keep.has(i));
}

export function fitStroke(points, { tolerance = 2.5, closed = false } = {}) {
  nonnegative(tolerance, 'tolerance');
  if (!Array.isArray(points)) throw new TypeError('Expected an array of stroke points');
  const raw = [];
  for (const p of points) {
    checkPoint(p);
    if (!raw.length || distance(raw.at(-1), p) > EPS) raw.push(p);
  }
  if (closed && raw.length && distance(raw[0], raw.at(-1)) <= EPS) raw.pop();
  if (raw.length < (closed ? 3 : 2)) return [];
  if (closed) raw.push(raw[0]);
  const budget = tolerance / 2;
  const pts = simplify(raw, budget, closed);
  const last = pts.length - 1;
  const tangents = pts.map((p, i) => {
    if (!closed && (i === 0 || i === last)) return null;
    const a = direction(pts[i ? i - 1 : last - 1], p), b = direction(p, pts[i === last ? 1 : i + 1]);
    // A near reversal has no meaningful smooth tangent. Retain it as a cusp.
    if (a[0] * b[0] + a[1] * b[1] < -0.94) return null;
    return direction([0, 0], [a[0] + b[0], a[1] + b[1]]);
  });
  const curves = [];
  for (let i = 0; i < last; i++) {
    const a = pts[i], b = pts[i + 1], chord = direction(a, b), len = distance(a, b);
    if (len <= EPS) continue;
    function handle(p, tangent, sign) {
      const v = budget && tangent ? tangent : chord;
      const sine = Math.abs(chord[0] * v[1] - chord[1] * v[0]);
      // The control polygon lies in the chord's tube. This keeps smoothing
      // from silently cutting across blocks at sharp bends.
      const reach = sign * Math.min(len / 3, sine > 1e-12 ? budget / sine : Infinity);
      return [p[0] + reach * v[0], p[1] + reach * v[1]];
    }
    curves.push([a.slice(), handle(a, tangents[i], 1), handle(b, tangents[i + 1], -1), b.slice()]);
  }
  return curves;
}

// Adaptive arc-length table. Use a geometric test as well as length excess so
// nearly straight curves at large map scales still sample close to the route.
export function table(curve) {
  const rows = [{ point: curve[0], distance: 0 }];
  let length = 0;
  function add(c, depth) {
    const [a, b, d, e] = c;
    const chord = distance(a, e);
    const excess = distance(a, b) + distance(b, d) + distance(d, e) - chord;
    if (depth < 20 && (excess > 0.00001 * Math.max(1, chord) ||
      segmentDistance(b, a, e) > 0.005 || segmentDistance(d, a, e) > 0.005)) {
      const [left, right] = subdivide(c, 0.5);
      add(left, depth + 1);
      add(right, depth + 1);
    } else if (chord > 0) {
      length += chord;
      rows.push({ point: e, distance: length });
    }
  }
  add(curve, 0);
  return rows;
}
export function measureChain(chain) {
  checkChain(chain);
  return chain.reduce((sum, c) => sum + table(c).at(-1).distance, 0);
}
export function stations(chain, step) {
  checkChain(chain);
  if (!(step > 0 && Number.isFinite(step))) throw new RangeError('step must be finite and positive');
  if (!chain.length) return [];
  const result = [{ point: chain[0][0].slice(), distance: 0, index: 0 }];
  let offset = 0;
  for (let i = 0; i < chain.length; i++) {
    const rows = table(chain[i]), length = rows.at(-1).distance;
    if (length <= EPS) continue;
    const count = Math.max(rows.length > 2 ? 3 : 1, Math.ceil(length / step));
    if (result.length + count > 1000000) throw new RangeError('Too many samples. Increase step.');
    let j = 1;
    for (let k = 1; k <= count; k++) {
      const s = length * k / count;
      while (j < rows.length - 1 && rows[j].distance < s) j++;
      const a = rows[j - 1], b = rows[j];
      const point = k === count ? chain[i][3].slice() : lerp(a.point, b.point, (s - a.distance) / (b.distance - a.distance));
      result.push({ point, distance: offset + s, index: i });
    }
    offset += length;
  }
  return result;
}
export function sampleChain(chain, step = 5) {
  return stations(chain, step).map(v => v.point);
}
