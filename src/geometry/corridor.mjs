import { analyzeDesign } from './analysis.mjs'
import { checkChain, distance, EPS, lerp, nonnegative } from './curves.mjs'
import { inside, sample } from '../spatial.mjs'

function direction(curve, t) {
  const [a, b, c, d] = curve, u = 1 - t
  const v = a.map((x, i) =>
    u * u * (b[i] - x) + 2 * u * t * (c[i] - b[i]) + t * t * (d[i] - c[i]))
  let speed = Math.hypot(...v)
  let cusp = false
  if (speed <= EPS) {
    // A collapsed handle at an endpoint can still have a well-defined
    // direction. At a stationary point use the first nonzero derivative.
    for (let i = 0; i < 2; i++) v[i] = (t === 1 ? -1 : 1) *
      (u * (a[i] - 2 * b[i] + c[i]) + t * (b[i] - 2 * c[i] + d[i]))
    speed = Math.hypot(...v)
    cusp = t > 0 && t < 1 && speed > EPS
    if (speed <= EPS) {
      v[0] = d[0] - a[0]
      v[1] = d[1] - a[1]
      speed = Math.hypot(...v)
    }
  }
  if (speed <= EPS) throw new Error('Cannot determine the corridor direction on a degenerate curve.')
  return [v[0] / speed, v[1] / speed, cusp]
}

function covered(rows, key) {
  let length = 0, known = false
  for (let i = 1; i < rows.length; i++) {
    const a = rows[i - 1], b = rows[i], ds = b.distance - a.distance
    if (a[key] == null || b[key] == null || ds <= 0) continue
    length += ds * (Number(a[key]) + Number(b[key])) / 2
    known = true
  }
  return known ? length : null
}

function shoreline(a, b) {
  return b?.anyWet === false
    ? { point: lerp(a.point, b.point, 0.5), distance: (a.distance + b.distance) / 2 }
    : { point: a.point, distance: a.distance }
}

function wetSpan(rows, first, last, tolerance) {
  const leftBank = rows[first - 1], rightBank = rows[last + 1]
  const start = shoreline(rows[first], leftBank), end = shoreline(rows[last], rightBank)
  const from = start.point, to = end.point, length = distance(from, to)
  const dx = to[0] - from[0], dy = to[1] - from[1]
  let complete = leftBank?.anyWet === false && rightBank?.anyWet === false
  let deviation = 0, worst = rows[first], previous = 0, reversal = null
  for (let i = first; i <= last; i++) {
    const row = rows[i], p = row.point
    if (!row.known) complete = false
    const along = length > EPS ? ((p[0] - from[0]) * dx + (p[1] - from[1]) * dy) / length : 0
    const t = length > EPS ? Math.max(0, Math.min(1, along / length)) : 0
    const gap = Math.hypot(p[0] - from[0] - t * dx, p[1] - from[1] - t * dy)
    if (gap > deviation) { deviation = gap; worst = row }
    if (along < previous - EPS || along > length + EPS) reversal ??= row
    previous = along
  }
  const straight = complete ? !reversal && deviation <= tolerance + EPS && length > EPS : null
  return {
    span: { start: start.distance, end: end.distance, length, from, to, deviation, straight, complete },
    worst: reversal ?? worst
  }
}

function preview(rows, limit) {
  if (!limit) return []
  const selected = []
  let i = 0
  for (let k = 0; k < limit; k++) {
    const s = rows.at(-1).distance * k / Math.max(1, limit - 1)
    if (limit >= rows.length) i = k
    else while (i + 1 < rows.length && Math.abs(rows[i + 1].distance - s) <= Math.abs(rows[i].distance - s)) i++
    if (selected.at(-1) !== rows[i]) selected.push(rows[i])
    if (i === rows.length - 1) break
  }
  return selected.map(({ distance, point, left, right, wet, leftWet, rightWet }) =>
    ({ distance, point, left, right, wet, leftWet, rightWet }))
}

// Half-width is the distance from the centreline to EACH edge, in metres.
// Wet intervals use all three traces. The straight deck test considers only
// complete crossings so an unknown bank cannot masquerade as a short span.
export function inspectCorridor(city, feature, options = {}) {
  const { halfWidth = 8, minRadius = 0, maxSpan = 0, straightTolerance = 0.25, step = 2,
    waterThreshold = 0.1, limit = 50, sampleLimit = 200 } = options
  const { cubics, mode = 'ground', kind } = feature ?? {}
  if (!['road', 'rail'].includes(kind) || !cubics?.length) throw new Error('Choose a road or railway to inspect.')
  if (!['ground', 'bridge', 'tunnel'].includes(mode)) throw new Error('Invalid corridor mode.')
  if (!city?.bounds) throw new Error('Map bounds are required to check the route edges.')
  for (const [k, n] of Object.entries({ halfWidth, minRadius, maxSpan, straightTolerance, waterThreshold })) nonnegative(n, k)
  if (!(step > 0 && Number.isFinite(step))) throw new RangeError('Choose a positive sample step.')
  if (!Number.isInteger(limit) || limit < 1 || limit > 200 ||
      !Number.isInteger(sampleLimit) || sampleLimit < 0 || sampleLimit > 2000)
    throw new RangeError('Use a result limit of 1–200 and a preview limit of 0–2000 samples.')
  checkChain(cubics)
  let budget = 0
  for (const [a, b, c, d] of cubics) {
    budget += Math.max(16, (distance(a, b) + distance(b, c) + distance(c, d)) / step)
    if (budget > 100000) throw new RangeError('Corridor check too large. Increase the step or choose a shorter route.')
  }
  // Constant Z isolates the horizontal curvature and gives us the parameter
  // on each piece, including both tangents at any abrupt change of heading.
  const design = analyzeDesign(cubics.map(c => c.map(p => [...p, 0])), { step })
  const issues = [], spans = [], rows = []
  let issueCount = 0, spanCount = 0, longestSpan = null, maxDeviation = null
  let unknownLength = 0, offMap, missing, tightest, firstWet, firstEdge, previousDirection
  const flag = (code, row, message, point = row.point) => {
    issueCount++
    if (issues.length < limit) issues.push({ code, distance: row.distance, index: row.index, point: point.slice(), message })
  }

  function wet(p, row) {
    if (!inside(city, p)) {
      offMap ??= { row, point: p }
      return null
    }
    const depth = city.water && city.depths ? sample(city, 'water', ...p) : null
    if (depth == null) {
      missing ??= { row, point: p }
      return null
    }
    return depth > waterThreshold
  }

  for (const row of design.profile) {
    const [x, y] = row.point, [dx, dy, cusp] = direction(cubics[row.index], row.t)
    if (cusp || (previousDirection && row.t === 0 && dx * previousDirection[0] + dy * previousDirection[1] < 1 - 1e-8))
      row.radius = 0
    if (row.t === 1) previousDirection = [dx, dy]
    if (row.radius != null && (!tightest || row.radius < tightest.radius)) tightest = row
    // With south-positive map Y, left of an eastbound path is negative Y.
    row.left = [x + halfWidth * dy, y - halfWidth * dx]
    row.right = [x - halfWidth * dy, y + halfWidth * dx]
    row.wet = wet(row.point, row)
    row.leftWet = wet(row.left, row)
    row.rightWet = wet(row.right, row)
    row.known = row.wet != null && row.leftWet != null && row.rightWet != null
    row.anyWet = row.wet || row.leftWet || row.rightWet ? true : row.known ? false : null
    row.edgeOnly = row.known ? !row.wet && (row.leftWet || row.rightWet) : null
    if (row.wet) firstWet ??= row
    if (!row.wet && (row.leftWet || row.rightWet)) firstEdge ??= row
    const prev = rows.at(-1)
    if (prev && (!prev.known || !row.known)) unknownLength += row.distance - prev.distance
    rows.push(row)
  }
  if (offMap) flag('off-map', offMap.row, 'The corridor extends beyond the map. Check the alignment and width.', offMap.point)
  if (missing) flag('missing-water', missing.row, 'Water depth is unavailable for part of the corridor.', missing.point)
  if (tightest && tightest.radius + EPS < minRadius)
    flag('radius', tightest, 'Minimum radius of ' + tightest.radius.toFixed(1) + ' m is below the ' + minRadius + ' m target.')
  if (mode === 'ground' && firstWet)
    flag('water', firstWet, 'The ground alignment crosses water. Check the bank or plan a structure.')
  if (mode === 'ground' && firstEdge) {
    const side = firstEdge.leftWet ? 'left' : 'right'
    flag('edge-water', firstEdge, 'The ' + side + ' edge reaches water. Review the corridor width or move inland.', firstEdge[side])
  }

  for (let i = 0; i < rows.length; i++) {
    if (!rows[i].anyWet) continue
    const first = i
    while (rows[i + 1]?.anyWet) i++
    const { span, worst } = wetSpan(rows, first, i, straightTolerance)
    spanCount++
    if (spans.length < limit) spans.push(span)
    if (span.complete) {
      longestSpan = Math.max(longestSpan ?? 0, span.length)
      maxDeviation = Math.max(maxDeviation ?? 0, span.deviation)
    }
    if (mode !== 'bridge') continue
    if (!span.complete)
      flag('span-incomplete', rows[first], 'A wet span lacks two verified banks or full water coverage. Check the bridge limits.')
    else {
      if (!span.straight)
        flag('curved-span', worst, 'The wet crossing bends or reverses. Place a straight deck between the banks and move the bends onto land.')
      if (maxSpan > 0 && span.length > maxSpan + EPS)
        flag('span-length', rows[first], 'A straight crossing of ' + span.length.toFixed(1) + ' m exceeds the ' + maxSpan + ' m span limit.')
    }
  }
  const summary = {
    length: design.length, halfWidth, minRadius: tightest?.radius ?? null,
    waterLength: covered(rows, 'wet'), leftWaterLength: covered(rows, 'leftWet'),
    rightWaterLength: covered(rows, 'rightWet'), edgeOnlyLength: covered(rows, 'edgeOnly'),
    coverageComplete: !offMap && !missing, unknownLength, spanCount, longestSpan, maxDeviation, issueCount
  }
  return { summary, issues, spans, samples: preview(rows, sampleLimit) }
}
