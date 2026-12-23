// Browser-only, read-only adapter. Slice just the ZIP directory and requested XML
// records from the chosen file. No filesystem paths, requests or game code.
const MiB = 1024 * 1024
const limits = { 'main.xml': MiB, 'transports.xml': 24 * MiB }
const utf8 = new TextDecoder('utf-8', { fatal: true })
const transportTypes = new Map([
  [0, 'bus'], [1, 'train'], [3, 'tram'], [4, 'ship'], [7, 'air'], [8, 'metro'], [10, 'ferry']
])

function check(ok, message = 'Invalid or unsupported CS2MapView ZIP archive.') {
  if (!ok) throw new Error(message)
}

const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1
  return n
})
function crc32(bytes) {
  let crc = 0xffffffff
  for (const byte of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255]
  return (crc ^ 0xffffffff) >>> 0
}
const u16 = (v, i) => v.getUint16(i, true)
const u32 = (v, i) => v.getUint32(i, true)
const text = (v, i, length) => utf8.decode(new Uint8Array(v.buffer, i, length))
async function read(file, at, count) {
  check(at >= 0 && at + count <= file.size)
  const data = await file.slice(at, at + count).arrayBuffer()
  check(data.byteLength === count)
  return new DataView(data)
}

async function directory(file, required=limits) {
  check(file instanceof Blob && file.size >= 22 && file.size <= 1024 * MiB,
    'Choose a .cs2map ZIP export up to 1 GiB.')
  const start = Math.max(0, file.size - 65535 - 22)
  const tail = await read(file, start, file.size - start)
  let end = tail.byteLength - 22
  while (end >= 0 && (u32(tail, end) !== 0x06054b50 || end + 22 + u16(tail, end + 20) !== tail.byteLength)) end--
  check(end >= 0 && u32(tail, end + 4) === 0)
  const count = u16(tail, end + 10), size = u32(tail, end + 12), at = u32(tail, end + 16)
  check(count > 0 && count <= 128 && u16(tail, end + 8) === count && size <= 256 * 1024 && at + size === start + end)
  const records = await read(file, at, size), entries = new Map(), names = new Set()
  let i = 0
  for (let j = 0; j < count; j++) {
    check(i + 46 <= size && u32(records, i) === 0x02014b50 && u16(records, i + 34) === 0)
    const nameSize = u16(records, i + 28), next = i + 46 + nameSize + u16(records, i + 30) + u16(records, i + 32)
    check(nameSize > 0 && nameSize <= 256 && next <= size)
    const name = text(records, i + 46, nameSize)
    check(/^[a-z0-9][a-z0-9_.-]*$/i.test(name) && !names.has(name.toLowerCase()),
      'Duplicate or unexpected entry name in the map archive.')
    names.add(name.toLowerCase())
    const flags = u16(records, i + 8), method = u16(records, i + 10)
    const crc = u32(records, i + 16), compressed = u32(records, i + 20), length = u32(records, i + 24)
    const offset = u32(records, i + 42)
    check(!(flags & ~0x80e) && (method === 0 || method === 8) && length !== 0xffffffff &&
      offset + 30 + nameSize + compressed <= at && (method !== 0 || compressed === length))
    if (Object.hasOwn(required, name)) {
      check(length > 0 && length <= required[name] && compressed > 0 && compressed <= required[name] + 65536,
        name + ' is empty or exceeds the import size limit.')
    }
    entries.set(name, { name, flags, method, crc, compressed, length, offset, nameSize })
    i = next
  }
  check(i === size)
  const ordered = [...entries.values()].sort((a, b) => a.offset - b.offset)
  for (const [j, entry] of ordered.entries()) {
    entry.end = ordered[j + 1]?.offset ?? at
    check(entry.offset + 30 + entry.nameSize + entry.compressed <= entry.end)
  }
  for (const name of Object.keys(required)) check(entries.has(name), 'The map export is missing ' + name + '.')
  return entries
}

async function extract(file, entry) {
  const { offset, nameSize, name, method, flags, length, compressed, crc, end } = entry
  const header = await read(file, offset, 30 + nameSize)
  check(u32(header, 0) === 0x04034b50 && u16(header, 6) === flags && u16(header, 8) === method &&
    u16(header, 26) === nameSize && text(header, 30, nameSize) === name)
  const data = offset + 30 + nameSize + u16(header, 28), after = data + compressed
  check(after <= end)
  const matches = (v, p) => u32(v, p) === crc && u32(v, p + 4) === compressed && u32(v, p + 8) === length
  if (flags & 8) {
    check(after + 12 <= end)
    const descriptor = await read(file, after, Math.min(16, end - after))
    check(matches(descriptor, 0) || (descriptor.byteLength === 16 && u32(descriptor, 0) === 0x08074b50 && matches(descriptor, 4)))
  } else check(matches(header, 14))

  let stream = file.slice(data, after).stream()
  if (method === 8) {
    check(typeof DecompressionStream === 'function', 'Open this export in a browser with raw DEFLATE support.')
    stream = stream.pipeThrough(new DecompressionStream('deflate-raw'))
  }
  const reader = stream.getReader(), bytes = new Uint8Array(length)
  let filled = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      check(filled + value.byteLength <= length, name + ' expanded beyond its declared size.')
      bytes.set(value, filled)
      filled += value.byteLength
    }
  } catch (e) {
    await reader.cancel().catch(() => {})
    throw e
  } finally { reader.releaseLock() }
  check(filled === length && crc32(bytes) === crc, 'Length or checksum mismatch in ' + name + '.')
  return utf8.decode(bytes)
}

function xml(source, expected) {
  const body = source.replace(/^\s*<\?xml\s+[^?]*\?>/i, '')
  check(!/<!|<\?|\u0000/.test(body), 'Unsupported XML declaration in CS2MapView export.')
  // Bound DOM allocation even if the XML consists of tiny empty elements.
  let tags = 0, attributes = 0
  for (let i = 0; i < body.length; i++) {
    if (body[i] === '<') tags++
    if (body[i] === '=') attributes++
  }
  check(tags <= 400000 && attributes <= 1100000, 'Too many elements in exported XML.')
  const doc = new DOMParser().parseFromString(body, 'application/xml')
  check(doc.documentElement?.tagName === expected && !doc.getElementsByTagName('parsererror').length,
    'Invalid ' + expected + ' XML in the export.')
  return doc.documentElement
}
function child(parent, tag, optional = false) {
  let match
  for (let e = parent.firstElementChild; e; e = e.nextElementSibling) if (e.tagName === tag) {
    check(!match, 'Duplicate ' + tag + ' in exported XML.')
    match = e
  }
  check(match || optional, 'Missing ' + tag + ' in exported XML.')
  return match
}
function *items(parent, container, tag) {
  for (let e = child(parent, container).firstElementChild; e; e = e.nextElementSibling) {
    check(e.tagName === tag, 'Unexpected item in ' + container + '.')
    yield e
  }
}
function scalar(e) {
  check(!e.firstElementChild, 'Expected a single value in exported XML.')
  return e.textContent.trim()
}
function integer(v, lo = 0, hi = 2147483647) {
  check(typeof v === 'string' && /^-?\d{1,10}$/.test(v) && Number(v) >= lo && Number(v) <= hi,
    'Invalid integer in exported transit data.')
  return Number(v)
}
function coordinate(v) {
  check(typeof v === 'string' && v.length <= 40 && /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(v) &&
    Math.abs(Number(v)) <= 65536, 'Missing or invalid map coordinate.')
  return Number(v)
}
function label(e, fallback) {
  const name = e.getAttribute('name')?.trim()
  check(!name || name.length <= 512, 'Transit name is too long.')
  return name || fallback
}
function colorOf(line) {
  const c = child(line, 'Color', true)
  if (!c) return '#42515c'
  const rgb = ['r', 'g', 'b'].map(k => integer(c.getAttribute(k), 0, 255))
  if (c.hasAttribute('a') && integer(c.getAttribute('a'), 0, 255) === 0 && rgb.every(v => v === 0)) return '#42515c'
  return '#' + rgb.map(v => v.toString(16).padStart(2, '0')).join('')
}
function matchCity(main, city, warnings) {
  const name = scalar(child(main, 'CityName')).normalize('NFC')
  check(name && name === city?.cityName?.trim().normalize('NFC'), 'The map export does not match the active city name.')
  const bounds = child(main, 'WorldBounds', true)
  if (bounds && city.bounds) {
    const keys = ['minX', 'maxX', 'minZ', 'maxZ']
    const values = keys.map(k => coordinate(bounds.getAttribute(k)))
    check(values[0] < values[1] && values[2] < values[3], 'Invalid exported world bounds.')
    if (values.some((v, i) => Math.abs(v - city.bounds[keys[i]]) > 1))
      warnings.push('World bounds differ. Verify alignment against the saved map. Coordinates have not been rescaled.')
  }
}

const distance = (p, q) => Math.hypot(q[0] - p[0], q[1] - p[1])
function appendCurve(line, curve) {
  const { points } = line, [a, b, c, d] = curve
  const gap = points.length ? distance(points.at(-1), a) : 0
  if (!points.length || gap > 0) points.push(a)
  const excess = distance(a, b) + distance(b, c) + distance(c, d) - distance(a, d)
  const steps = excess < 0.01 ? 1 : excess < 1 ? 4 : 12
  for (let i = 1; i <= steps; i++) {
    const t = i / steps, u = 1 - t
    const p = i === steps ? d : a.map((x, k) => u ** 3 * x + 3 * u * t * (u * b[k] + t * c[k]) + t ** 3 * d[k])
    line.curveLength += distance(points.at(-1), p)
    points.push(p)
  }
  line.curves.push(curve)
  return gap
}

function readTransit(root, warnings) {
  const byEntity = new Map(), stops = new Set()
  let curveCount = 0, references = 0, gaps = 0, empty = 0, unknown = 0, missing = 0
  for (const e of items(root, 'Lines', 'Line')) {
    const entity = integer(e.getAttribute('entity'))
    check(!byEntity.has(entity) && byEntity.size < 2000, 'Duplicate or excessive transit line entities.')
    const type = transportTypes.get(integer(e.getAttribute('type'), -1)) ?? 'other'
    if (type === 'other') unknown++
    const code = String(integer(e.getAttribute('no')))
    const cargo = e.getAttribute('cargo') ?? 'false'
    check(['true', 'false', '0', '1'].includes(cargo), 'Invalid transit cargo flag.')
    const line = {
      id: 'export-' + entity, kind: 'transit', points: [], curves: [], curveLength: 0,
      name: label(e, type[0].toUpperCase() + type.slice(1) + ' ' + code),
      transport: { code, type, color: colorOf(e), cargo: cargo === 'true' || cargo === '1', stops: [] }
    }
    for (const segment of items(e, 'Segments', 'Segment')) {
      for (const c of items(segment, 'Curves', 'Curve')) {
        check(++curveCount <= 80000, 'Too many transit curves in the export.')
        // Curve controls are already in map coordinates. Only stop Z needs a flip.
        const curve = [0, 1, 2, 3].map(i => [coordinate(c.getAttribute('x' + i)), coordinate(c.getAttribute('y' + i))])
        if (appendCurve(line, curve) > 0.1) gaps++
      }
    }
    if (!line.curves.length) empty++
    byEntity.set(entity, line)
  }
  for (const e of items(root, 'Stops', 'Stop')) {
    const entity = integer(e.getAttribute('entity'))
    check(!stops.has(entity) && stops.size < 25000, 'Duplicate or excessive transit stop entities.')
    stops.add(entity)
    const pos = child(e, 'Position')
    const point = [coordinate(scalar(child(pos, 'X'))), -coordinate(scalar(child(pos, 'Z')))]
    const name = label(e, 'Stop ' + entity)
    const seen = new Set()
    for (const ref of items(e, 'Lines', 'Line')) {
      check(++references <= 100000, 'Too many transit stop references.')
      const id = integer(scalar(ref))
      if (seen.has(id)) continue
      seen.add(id)
      const line = byEntity.get(id)
      if (!line) missing++
      else line.transport.stops.push({ point: point.slice(), name })
    }
  }
  if (empty) warnings.push('Omitted ' + empty + (empty === 1 ? ' line' : ' lines') + ' without route curves.')
  if (unknown) warnings.push('Unrecognized modes on ' + unknown + (unknown === 1 ? ' line' : ' lines') + ' appear as Other.')
  if (missing) warnings.push('Ignored ' + missing + (missing === 1 ? ' stop link' : ' stop links') + ' to missing line entities.')
  if (gaps) warnings.push('Left ' + gaps + (gaps === 1 ? ' gap' : ' gaps') + ' open between exported curves.')
  const lines = [...byEntity.values()].filter(l => l.curves.length)
  if (!lines.length && !empty) warnings.push('This export has no transit lines.')
  return lines
}

export async function readMapView(file, city) {
  const entries = await directory(file), warnings = []
  const main = xml(await extract(file, entries.get('main.xml')), 'CS2MainData')
  matchCity(main, city, warnings)
  const data = xml(await extract(file, entries.get('transports.xml')), 'CS2TransportLineData')
  return { lines: readTransit(data, warnings), warnings }
}

// This optional comparison deliberately uses different members and limits
// from the transit reader. Empty transit data is valid on a new map.
export async function readNetworkReference(file,city){
  const required={'main.xml':MiB,'roads.xml':32*MiB,'rails.xml':24*MiB}
  const entries=await directory(file,required),warnings=[]
  const root=xml(await extract(file,entries.get('main.xml')),'CS2MainData')
  const name=scalar(child(root,'CityName')).normalize('NFC')
  const alias=city.cityName==='Cheboygan, MI'&&name==='Cheboygan'
  matchCity(root,alias?{...city,cityName:name}:city,warnings)
  if(alias){
    check(city.bounds&&child(root,'WorldBounds',true)&&!warnings.length,'The earlier map needs matching bounds.')
    warnings.push('Earlier Cheboygan name. Confirm alignment at a known bridge.')
  }
  const result={alias,warnings}
  for(const [kind,stem] of [['roads','Road'],['rails','Rail']]){
    const data=xml(await extract(file,entries.get(kind+'.xml')),'CS2'+stem+'sData')
    const curves=result[kind]=[]
    for(const segment of items(data,stem+'Segments','Segment')){
      check(curves.length<60000,'Network comparison exceeds 60,000 segments per layer.')
      const c=child(segment,'Curve')
      curves.push([0,1,2,3].map(i=>[coordinate(c.getAttribute('x'+i)),coordinate(c.getAttribute('y'+i))]))
    }
  }
  return result
}
