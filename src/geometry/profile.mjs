import { analyzeRoute } from './analysis.mjs'
import { checkChain, EPS, lerp, nonnegative, table } from './curves.mjs'

// The input height is at the intersection of two grade tangents (PVI).
// A symmetric vertical curve generally passes above or below that point.
function onCurve(p, s) {
  const u = (s - p.begin) / p.transition
  const change = p.gradeOut - p.gradeIn
  const height = p.height + (p.gradeIn * (s - p.distance) + change * p.transition * u * u / 2) / 100
  return { height, grade: p.gradeIn + change * u }
}
function firstAfter(items, distance) {
  let lo = 0, hi = items.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (items[mid].distance <= distance) lo = mid + 1
    else hi = mid
  }
  return lo
}

export function compileProfile(length, design) {
  if (!Number.isFinite(length) || length <= EPS) throw new RangeError('A vertical profile needs a route with positive length.')
  const { limit = 0.95, clearance = 5, points } = design ?? {}
  if (!Number.isFinite(limit) || limit <= 0) throw new RangeError('Choose a positive grade limit in percent.')
  nonnegative(clearance, 'Clearance')
  if (!Array.isArray(points) || points.length < 2 || points[0]?.fraction !== 0 || points.at(-1)?.fraction !== 1)
    throw new RangeError('Vertical controls must start at fraction 0 and end at 1.')
  const controls = []
  let maxGrade = 0
  for (const [index, input] of points.entries()) {
    const { fraction, height, transition = 0 } = input ?? {}
    if (!Number.isFinite(fraction) || fraction < 0 || fraction > 1 || !Number.isFinite(height))
      throw new RangeError('Use finite elevations and route fractions between 0 and 1.')
    nonnegative(transition, 'Transition length')
    if ((index === 0 || index === points.length - 1) && transition !== 0)
      throw new RangeError('Endpoint transitions must have zero length.')
    const distance = fraction * length, begin = distance - transition / 2, end = distance + transition / 2
    if (transition > 0 && !(begin < distance && end > distance))
      throw new RangeError('Transition is too short to resolve at this location.')
    const prior = controls.at(-1)
    let gradeIn = null
    if (prior) {
      const run = distance - prior.distance
      if (run <= EPS) throw new RangeError('Vertical controls need strictly increasing fractions.')
      if (prior.end > begin + 1e-9)
        throw new RangeError('Vertical curves overlap or extend past an endpoint. Shorten the transitions.')
      gradeIn = 100 * (height - prior.height) / run
      if (!Number.isFinite(gradeIn)) throw new RangeError('Vertical grade is outside the numeric range.')
      prior.gradeOut = gradeIn
      maxGrade = Math.max(maxGrade, Math.abs(gradeIn))
    }
    controls.push({ fraction, distance, height, transition, begin, end, gradeIn, gradeOut: null })
  }
  for (const p of controls) {
    p.actualHeight = p.transition ? onCurve(p, p.distance).height : p.height
    if (!Number.isFinite(p.actualHeight)) throw new RangeError('Vertical curve elevation is outside the numeric range.')
    Object.freeze(p)
  }
  Object.freeze(controls)
  const last = controls.at(-1)
  const netGrade = 100 * (last.height - controls[0].height) / length
  function at(s) {
    if (!Number.isFinite(s) || s < 0 || s > length) throw new RangeError('Station is outside the route.')
    if (s === length) return { height: last.height, grade: last.gradeIn }
    const i = firstAfter(controls, s), a = controls[i - 1], b = controls[i]
    if (a.transition && s <= a.end) return onCurve(a, s)
    if (b.transition && s >= b.begin) return onCurve(b, s)
    return { height: a.height + a.gradeOut * (s - a.distance) / 100, grade: a.gradeOut }
  }
  return { length, limit, clearance, controls, netGrade, maxGrade, at }
}

// Locate special stations on the same adaptive arc-length tables as analyzeRoute.
// A short transition can fit entirely between two ordinary terrain samples.
function alignment(cubics) {
  checkChain(cubics)
  const parts = []
  let length = 0
  for (const [index, cubic] of cubics.entries()) {
    const rows = table(cubic), span = rows.at(-1).distance
    if (span <= EPS) continue
    parts.push({ distance: length, rows, index })
    length += span
  }
  function locate(s) {
    const part = parts[firstAfter(parts, s) - 1], local = s - part.distance
    const i = Math.min(firstAfter(part.rows, local), part.rows.length - 1)
    const a = part.rows[i - 1], b = part.rows[i]
    const point = lerp(a.point, b.point, (local - a.distance) / (b.distance - a.distance))
    return { point, index: part.index, distance: s }
  }
  return { length, locate }
}

function criticalStations(compiled) {
  const { controls, length, maxGrade } = compiled
  const marks = new Set([0, length])
  let peak
  for (const [i, p] of controls.entries()) {
    marks.add(p.distance)
    if (p.transition) {
      marks.add(Math.max(0, p.begin))
      marks.add(Math.min(length, p.end))
      if (p.gradeIn * p.gradeOut < 0)
        marks.add(p.begin + p.transition * (-p.gradeIn / (p.gradeOut - p.gradeIn)))
    }
    // Along a parabola, slope varies linearly. The peak absolute slope is
    // attained on a tangent or at a boundary shared by two curves.
    if (peak == null && i > 0 && Math.abs(p.gradeIn) === maxGrade) {
      peak = Math.min(length, Math.max(0, (controls[i - 1].end + p.begin) / 2))
      marks.add(peak)
    }
  }
  return { marks, peak }
}

export function verticalProfile(cubics, design, options = {}) {
  const { mode = 'ground', elevation, water, step = 5, waterThreshold = 0.1 } = options
  const { length, locate } = alignment(cubics)
  const compiled = compileProfile(length, design)
  const { limit, clearance, netGrade, maxGrade, controls, at } = compiled
  const { marks, peak } = criticalStations(compiled)
  const { profile } = analyzeRoute(cubics, { mode, step, elevation, water, waterThreshold })
  const existing = new Set(profile.map(row => row.distance))
  for (const s of marks) if (!existing.has(s)) {
    const row = locate(s)
    const ground = elevation?.(...row.point), depth = water?.(...row.point)
    row.elevation = Number.isFinite(ground) ? ground : null
    row.water = Number.isFinite(depth) ? Math.max(depth, 0) : null
    row.wet = typeof depth === 'boolean' ? depth : row.water == null ? null : row.water > waterThreshold
    profile.push(row)
  }
  profile.sort((a, b) => a.distance - b.distance)
  // Fractional controls can land a few floating-point units from an ordinary
  // station. Keep the exact design station and omit the duplicate interval.
  let count = 0
  for (const row of profile) {
    if (count && row.distance - profile[count - 1].distance <= 1e-9) {
      if (marks.has(row.distance)) profile[count - 1] = row
    } else profile[count++] = row
  }
  profile.length = count

  const issues = []
  function flag(code, row, message) {
    issues.push({ code, message, point: row.point.slice(), distance: row.distance, index: row.index })
  }
  if (maxGrade > limit + EPS)
    flag('grade', locate(peak), 'Peak design grade of ' + maxGrade.toFixed(2) + '% exceeds ' + limit + '%.')
  for (const p of controls) {
    if (!p.transition && p.gradeIn != null && p.gradeOut != null && Math.abs(p.gradeIn - p.gradeOut) > EPS)
      flag('abrupt', locate(p.distance), 'Grade changes from ' + p.gradeIn.toFixed(2) + '% to ' + p.gradeOut.toFixed(2) + '% without a vertical curve.')
  }

  let cut = null, fill = null, lowest = null, shallowest = null, firstWet = null, waterLength = 0
  let noElevation = null, noWater = null, noDepth = null, prev = null
  for (const row of profile) {
    const { elevation: ground, water: depth, wet, distance: s } = row
    const { height, grade } = at(Math.min(s, length))
    row.height = height
    row.grade = grade
    row.delta = ground == null ? null : height - ground
    row.groundGrade = null
    if (ground == null) noElevation ??= row
    if (wet == null && (water || mode === 'bridge')) noWater ??= row
    if (wet) firstWet ??= row
    if (prev) {
      const ds = s - prev.distance
      if (ground != null && prev.elevation != null && ds > EPS) row.groundGrade = 100 * (ground - prev.elevation) / ds
      if (wet != null && prev.wet != null) waterLength += ds * (Number(wet) + Number(prev.wet)) / 2
    }
    prev = row
    if (ground == null) continue
    if (mode === 'ground') {
      if (row.delta < -EPS && (!cut || row.delta < cut.delta)) cut = row
      if (row.delta > EPS && (!fill || row.delta > fill.delta)) fill = row
    } else if (mode === 'bridge' && wet) {
      if (depth == null) noDepth ??= row
      else {
        row.clearance = height - (ground + depth)
        if (!lowest || row.clearance < lowest.clearance) lowest = row
      }
    } else if (mode === 'tunnel') {
      row.cover = ground - height
      if (!shallowest || row.cover < shallowest.cover) shallowest = row
    }
  }
  if (noElevation) flag('missing-elevation', noElevation, 'Ground height is unknown for part of this route.')
  if (noWater) flag('missing-water', noWater, 'Water coverage is unknown for part of this route.')
  if (noDepth) flag('missing-depth', noDepth, 'Bridge clearance requires water depth in metres.')
  if (mode === 'ground' && firstWet)
    flag('water', firstWet, 'Ground alignment crosses about ' + Math.round(waterLength) + ' m of water. Review the crossing.')
  if (lowest && lowest.clearance < clearance - EPS)
    flag('clearance', lowest, 'Lowest bridge clearance of ' + lowest.clearance.toFixed(2) + ' m is below ' + clearance + ' m.')
  if (shallowest && shallowest.cover < clearance - EPS)
    flag('cover', shallowest, 'Least tunnel cover of ' + shallowest.cover.toFixed(2) + ' m is below ' + clearance + ' m.')
  return { length, mode, limit, clearance, netGrade, maxGrade, waterLength, cut, fill,
    minClearance: lowest?.clearance ?? null, minCover: shallowest?.cover ?? null, issues, profile, controls }
}
