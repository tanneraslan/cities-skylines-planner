import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { crc32, deflateRawSync } from 'node:zlib'
import { chromium } from 'playwright'

// Build small synthetic archives entirely in memory. The import itself always
// runs in Chromium, using a browser File and the production module verbatim.
function zip(entries) {
  const chunks = [], central = []
  let offset = 0
  for (const [name, xml, options = {}] of entries) {
    const key = Buffer.from(name), data = Buffer.from(xml)
    const method = options.stored ? 0 : 8, payload = method ? deflateRawSync(data) : data
    const flags = 0x800 | (options.descriptor ? 8 : 0) | (options.flags ?? 0)
    const values = Buffer.alloc(12)
    values.writeUInt32LE(options.crc ?? crc32(data), 0)
    values.writeUInt32LE(payload.length, 4)
    values.writeUInt32LE(options.length ?? data.length, 8)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(flags, 6)
    local.writeUInt16LE(method, 8)
    if (!options.descriptor) values.copy(local, 14)
    local.writeUInt16LE(key.length, 26)
    const record = Buffer.alloc(46)
    record.writeUInt32LE(0x02014b50)
    record.writeUInt16LE(20, 4)
    local.copy(record, 6, 4, 30)
    values.copy(record, 16)
    record.writeUInt32LE(offset, 42)
    central.push(record, key)
    chunks.push(local, key, payload)
    offset += local.length + key.length + payload.length
    if (options.descriptor) {
      const signature = Buffer.alloc(4)
      signature.writeUInt32LE(0x08074b50)
      chunks.push(signature, values)
      offset += 16
    }
  }
  const directory = Buffer.concat(central), end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(directory.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...chunks, directory, end])
}

const area = { cityName: 'Rivière & Port', bounds: { minX: -7168, minZ: -7168, maxX: 7168, maxZ: 7168 } }
const header = '<?xml version="1.0" encoding="utf-8"?>'
const main = header + '<CS2MainData><FileVersion>1.2.3.4</FileVersion><CityName>Rivière &amp; Port</CityName>' +
  '<WorldBounds minX="-7168" minZ="-7168" maxX="7168" maxZ="7168" /></CS2MainData>'
const curve = '<Curve x0="-10" y0="25" x1="-10" y1="75" x2="90" y2="75" x3="90" y3="25" />'
const line = (id, type, geometry = curve, cargo = false) =>
  '<Line entity="' + id + '" type="' + type + '" no="17" name="Pier &amp; Yard" cargo="' + cargo + '">' +
  '<Segments><Segment><Curves>' + geometry + '</Curves></Segment></Segments>' +
  '<Color a="255" r="8" g="90" b="255" /></Line>'
const stop = '<Stop entity="329" name="Bay"><Position><X>3.2E1</X><Y>190</Y><Z>15</Z></Position>' +
  '<Lines><Line>312</Line><Line>312</Line><Line>456</Line></Lines></Stop>'
const transport = (lines, stops = '') => header +
  '<CS2TransportLineData xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><Lines>' + lines +
  '</Lines><Stops>' + stops + '</Stops></CS2TransportLineData>'
const routes = transport(line(312, 8) + line(456, 1, curve, true), stop)
const archive = (xml = routes, metadata = main, options = {}) =>
  zip([['main.xml', metadata, { stored: true }], ['transports.xml', xml, options]])

const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const executablePath = process.env.PLANNER_BROWSER || (existsSync(edge) ? edge : chromium.executablePath())
test('browser reads CS2MapView transit without network or disk extraction', {
  timeout: 30000, skip: existsSync(executablePath) ? false : 'Install Playwright Chromium or set PLANNER_BROWSER'
}, async t => {
  const browser = await chromium.launch({ executablePath })
  t.after(() => browser.close())
  const page = await browser.newPage()
  const requests = []
  await page.route('**/*', route => { requests.push(route.request().url()); return route.abort() })
  await page.evaluate(async source => {
    const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }))
    const reader=await import(url)
    window.readMapView=reader.readMapView
    window.readNetworkReference=reader.readNetworkReference
    URL.revokeObjectURL(url)
  }, readFileSync(new URL('./reader.mjs', import.meta.url), 'utf8'))
  const read = (bytes, city = area) => page.evaluate(async ({ data, city }) => {
    const file = new File([Uint8Array.from(atob(data), c => c.charCodeAt(0))], 'fixture.cs2map')
    return window.readMapView(file, city)
  }, { data: bytes.toString('base64'), city })

  await t.test('reads road and rail references without transit and keeps map Y as south',async()=>{
    const file=zip([['main.xml',main],['roads.xml','<CS2RoadsData><RoadSegments><Segment>'+curve+'</Segment></RoadSegments></CS2RoadsData>'],
      ['rails.xml','<CS2RailsData><RailSegments/></CS2RailsData>']])
    const ref=await page.evaluate(({data,city})=>window.readNetworkReference(new Blob([Uint8Array.from(atob(data),c=>c.charCodeAt(0))]),city),
      {data:file.toString('base64'),city:area})
    assert.deepEqual(ref.roads,[[[-10,25],[-10,75],[90,75],[90,25]]])
    assert.deepEqual(ref.rails,[])
  })
  await t.test('preserves entity IDs, numeric mode, cargo flag, exact cubic, color and shared stop', async () => {
    const { lines, warnings } = await read(zip([
      ['terrain.dat', 'ignored', { crc: 0 }], ['transports.xml', routes, { descriptor: true }], ['main.xml', main]
    ]))
    assert.deepEqual(warnings, [])
    assert.deepEqual(lines.map(l => l.id), ['export-312', 'export-456'])
    assert.equal(lines[0].kind, 'transit')
    assert.equal(lines[0].name, 'Pier & Yard')
    assert.deepEqual(lines[0].curves, [[[-10, 25], [-10, 75], [90, 75], [90, 25]]])
    assert.deepEqual(lines[0].points[0], [-10, 25])
    assert.deepEqual(lines[0].points.at(-1), [90, 25])
    assert.ok(lines[0].curveLength > 100)
    assert.deepEqual(lines[0].transport, {
      type: 'metro', code: '17', cargo: false, color: '#085aff', stops: [{ point: [32, -15], name: 'Bay' }]
    })
    assert.equal(lines[1].transport.type, 'train')
    assert.equal(lines[1].transport.cargo, true)
    assert.deepEqual(lines[1].transport.stops, lines[0].transport.stops)
  })
  await t.test('mapped service types, empty geometry, unsupported mode, unmatched references and bounds', async () => {
    const result = await read(archive(transport(
      [0, 1, 3, 4, 7, 8, 10, 33].map((type, i) => line(i + 1, type)).join('') + line(90, 4, ''), stop
    ), main.replace('minX="-7168"', 'minX="-10240"')))
    assert.deepEqual(result.lines.map(l => l.transport.type), ['bus', 'train', 'tram', 'ship', 'air', 'metro', 'ferry', 'other'])
    for (const issue of [/bounds/i, /omitted/i, /unrecognized/i, /missing line/i])
      assert.ok(result.warnings.some(w => issue.test(w)))
    assert.equal((await read(archive(transport('')))).lines.length, 0)
  })
  await t.test('a gap between source curves contributes no invented route length', async () => {
    const single = await read(archive(transport(line(1, 0))))
    const multiple = await read(archive(transport(line(1, 0, curve + '</Curves></Segment><Segment><Curves>' + curve))))
    assert.equal(multiple.lines[0].curves.length, 2)
    assert.ok(Math.abs(multiple.lines[0].curveLength - 2 * single.lines[0].curveLength) < 1e-6)
    assert.match(multiple.warnings[0], /gap/i)
  })
  await t.test('ZIP validation rejects duplicate, missing, truncated, encrypted and overlarge records', async () => {
    await assert.rejects(read(zip([['main.xml', main]])), /missing transports/i)
    await assert.rejects(read(zip([['main.xml', main], ['MAIN.xml', main]])), /duplicate/i)
    await assert.rejects(read(zip([['..\/main.xml', main]])), /entry name/i)
    await assert.rejects(read(archive().subarray(0, -1)), /ZIP/i)
    await assert.rejects(read(archive(routes, main, { flags: 1 })), /ZIP/i)
    await assert.rejects(read(archive(routes, main, { length: 30000000 })), /size limit/i)
    await assert.rejects(read(archive(routes, main, { length: 70 })), /expanded/i)
    await assert.rejects(read(archive(routes, main, { crc: 1 })), /checksum/i)
    const changed = archive()
    changed[30] = 0x6e
    await assert.rejects(read(changed), /ZIP/i)
  })
  await t.test('city mismatch, duplicate entities, unsafe XML and invalid fields fail closed', async () => {
    await assert.rejects(read(archive(), { cityName: 'Other City' }), /active city/i)
    await assert.rejects(read(archive(routes, main.replace('</CityName>', '</CityName><CityName>two</CityName>'))), /duplicate/i)
    await assert.rejects(read(archive('<!DOCTYPE x>' + routes)), /declaration/i)
    await assert.rejects(read(archive('<?xml-stylesheet href="other"?>' + routes)), /declaration/i)
    await assert.rejects(read(archive(routes.slice(0, -8))), /invalid/i)
    await assert.rejects(read(archive(transport(line(1, 0) + line(1, 3)))), /duplicate/i)
    await assert.rejects(read(archive(routes.replace('y0="25"', 'y0="NaN"'))), /coordinate/i)
    await assert.rejects(read(archive(routes.replace('<Z>15', '<Z>90000'))), /coordinate/i)
    await assert.rejects(read(archive(routes.replace('b="255"', 'b="256"'))), /integer/i)
  })
  assert.deepEqual(requests, [])
})
