import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32 } from 'node:zlib';
import { choices, label, profile } from './cities.mjs';
import { publish } from '../../tools/saves/publish.mjs';

const launcher = fileURLToPath(new URL('./launch.mjs', import.meta.url));
const name = 'Fixture only & $(echo example)*';
async function isolate(t) {
  const root = await mkdtemp(join(tmpdir(), 'planner launcher-'));
  const home = join(root, 'private');
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 4 }));
  return { root, home };
}

// Stored metadata and an intentionally empty data member. Discovery must never read the latter.
function metadata(cityName) {
  const zip = [], directory = [];
  let start = 0;
  for (const [suffix, data] of [
    ['SaveGameMetadata', Buffer.from(JSON.stringify({ cityName }))],
    ['SaveGameData', Buffer.alloc(0)],
  ]) {
    const filename = Buffer.from('Fixture.' + suffix);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50);
    local.writeUInt32LE(crc32(data), 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(filename.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50);
    local.copy(central, 6, 4);
    central.writeUInt32LE(start, 42);
    directory.push(central, filename);
    zip.push(local, filename, data);
    start += 30 + filename.length + data.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(2, 8);
  end.writeUInt16LE(2, 10);
  end.writeUInt32LE(Buffer.concat(directory).length, 12);
  end.writeUInt32LE(start, 16);
  return Buffer.concat([...zip, ...directory, end]);
}

test('metadata menu is local, deduplicated, ordered and safe for special characters', async t => {
  const { root, home } = await isolate(t);
  const saves = join(root, 'Saves');
  const dir = join(saves, 'private-account');
  await mkdir(dir, { recursive: true });
  for (const [i, n] of [name, 'Another city', name].entries()) {
    const file = join(dir, i + '.cok');
    await writeFile(file, metadata(n));
    await utimes(file, 100 + i, 100 + i);
  }
  await writeFile(join(dir, 'partial.cok'), 'x');
  const { list, skipped } = await choices(home, { city: 'Another city', home, saved: true }, saves);
  assert.equal(skipped, 1);
  assert.equal(list.length, 2);
  assert.equal(list[0].city, name);
  assert.equal(list[0].home, profile(home, name));
  assert.equal(list[1].home, home);
  assert.equal(JSON.stringify(list).includes('private-account'), false);
  assert.equal(label('Map\n\u001b[31m'), 'Map??[31m');
  const fresh = await choices(home, null, saves);
  assert.equal(fresh.list[0].home, home);
});

for (const mode of ['demo', 'snapshot', 'live']) {
  test('foreground ' + mode + ' binds loopback and stops on Enter', { timeout: 15000 }, async t => {
    const { root, home } = await isolate(t);
    if (mode !== 'demo') {
      await publish(join(home, 'city'), { cityName: name, data: Buffer.from('demo') }, {
        modifiedMs: 12345,
        decodeFn: () => ({
          network: [], prefabs: [], waterways: [], unresolved: 0,
          terrain: Buffer.alloc(2), water: Buffer.alloc(4), bounds: { minX: -1, maxX: 1, minZ: -1, maxZ: 1 },
        }),
      });
    }
    const child = spawn(process.execPath, [launcher, '--no-browser'], {
      cwd: root, windowsHide: true,
      env: { ...process.env, USERPROFILE: root, HOME: root, PLANNER_HOME: home, PORT: '0' },
    });
    const exit = once(child, 'exit');
    const guard = setTimeout(() => child.kill(), 10000);
    let output = '', errors = '';
    child.stderr.on('data', b => { errors += b; });
    try {
      const url = await new Promise((resolve, reject) => {
        let sent = false;
        child.once('error', reject);
        child.once('exit', () => reject(Error('Unexpected shutdown. ' + output + errors)));
        child.stdout.on('data', b => {
          output += b;
          if (!sent && output.includes('Choose [')) {
            sent = true;
            child.stdin.write(({ demo: 'D', live: '', snapshot: 'S' })[mode] + '\n');
          }
          const m = /Open (http:\/\/127\.0\.0\.1:\d+)/.exec(output);
          if (m) resolve(m[1]);
        });
      });
      const response = await fetch(url + '/api/status', {
        headers: { 'x-planner': '1' }, signal: AbortSignal.timeout(3000),
      });
      assert.equal(response.status, 200);
      const status = await response.json();
      assert.equal(Boolean(status.watch), mode === 'live');
      const toggle = (body, headers = {}) => fetch(url + '/api/watch', {
        method: 'POST', body: JSON.stringify(body),
        headers: { 'x-planner': '1', 'content-type': 'application/json', ...headers },
      });
      assert.equal((await toggle({ paused: true }, { origin: 'https://outside.invalid' })).status, 403);
      assert.equal((await toggle({ paused: true }, { 'x-planner': '0' })).status, 403);
      if (mode === 'live') {
        assert.equal((await toggle({ paused: 'true' })).status, 400);
        assert.equal((await toggle({ paused: true, file: 'x' })).status, 400);
        assert.equal((await toggle({ paused: true, file: 'x'.repeat(160) })).status, 413);
        assert.equal((await (await toggle({ paused: true })).json()).paused, true);
        const paused = await (await fetch(url + '/api/status', { headers: { 'x-planner': '1' } })).json();
        assert.equal(paused.watch.paused, true);
        assert.equal(paused.revision, status.revision);
        assert.equal(paused.snapshot, status.snapshot);
        assert.equal((await (await toggle({ paused: false })).json()).paused, false);
        await toggle({ paused: true });
      } else assert.equal((await toggle({ paused: true })).status, 409);
      child.stdin.write('\n');
      const [code] = await exit;
      assert.equal(code, 0, errors);
      assert.ok(!output.includes(root));
      assert.ok(!errors.includes(root));
      const entries = await readdir(home);
      if (mode === 'demo') assert.deepEqual(entries, ['windows-demo']);
      else assert.ok(entries.includes('plans.sqlite'));
    } finally {
      clearTimeout(guard);
      if (child.exitCode == null && child.signalCode == null) child.kill();
      await exit;
    }
  });
}
