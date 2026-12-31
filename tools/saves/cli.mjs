import { setTimeout as wait } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { check } from './archive.mjs';
import { verify } from './publish.mjs';
import { sync } from './sync.mjs';

const help = [
  'node tools/saves/cli.mjs once|watch --city "Example City" [--dir saves-folder]',
  'node tools/saves/cli.mjs once|watch --file example.cok [--city "Example City"]',
  'node tools/saves/cli.mjs verify [--out .local/city]',
  '',
  'Directory mode selects the newest matching save by modification time.',
  'Windows uses the local Cities Skylines II Saves folder by default.',
  '--out defaults to .local/city. Use a separate output directory per city.',
  '--settle-ms 1200 waits for stable input. watch polls every --interval-ms 5000.',
  'Only once --file allows rollback. End watch with Ctrl+C.',
].join('\n');

function formatError(e) {
  if (e instanceof SyntaxError) return 'Malformed JSON in save metadata or snapshot.';
  if (e.path) {
    return e.code === 'ENOENT' ? 'Missing file or directory. Check --file, --dir and --out.'
      : 'Filesystem error (' + e.code + '). Check paths, write access and free space.';
  }
  return e.message;
}

function report(status, m, skipped = 0) {
  return status + ' ' + m.id + ' | ' + m.network.roads + ' roads, ' + m.network.rails +
    ' rails, ' + m.waterways.count + ' waterways, ' + m.prefabs.count + ' prefabs' +
    (m.places ? ', ' + m.places.buildings + ' buildings, ' + m.places.stops + ' stops, ' +
      m.places.connections + ' outside connections' : '') +
    (m.lines ? ', ' + m.lines.count + ' lines' : '') +
    (m.lines?.pathCount != null ? ' (' + m.lines.pathCount + ' lane paths)' : '') +
    (m.districts ? ', ' + m.districts.count + ' districts' : '') +
    (m.paths ? ', ' + m.paths.count + ' paths' : '') +
    (m.zoning ? ', ' + m.zoning.count + ' painted cells' : '') +
    (m.zoning?.gridCells!=null ? ', ' + m.zoning.gridCells + ' game grid cells' : '') +
    (m.utilities ? ', ' + m.utilities.power + ' power lines, ' + m.utilities.pipe + ' pipes' : '') +
    (skipped ? ' | skipped ' + skipped + ' unreadable candidate(s)' : '') +
    (status === 'older' ? ' | keeping latest snapshot. Use once --file for explicit rollback.' : '');
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      city: { type: 'string' }, file: { type: 'string' }, dir: { type: 'string' },
      out: { type: 'string', default: '.local/city' },
      'settle-ms': { type: 'string', default: '1200' },
      'interval-ms': { type: 'string', default: '5000' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) return console.log(help);
  const [command] = positionals;
  check(positionals.length === 1 && ['watch', 'once', 'verify'].includes(command), help);
  const { city, dir, file, out } = values;
  check(out.trim(), 'Expected an output directory for --out.');
  if (command === 'verify') return console.log(report('verified', await verify(out)));
  check(!file || !dir, 'Choose either --dir or --file.');
  check(file || city?.trim(), 'Specify --city with the exact in-game city name or choose --file.');
  const settle = Number(values['settle-ms']);
  const interval = Number(values['interval-ms']);
  check(Number.isInteger(settle) && settle >= 100 && settle <= 60000, 'Use --settle-ms 100 to 60000.');
  check(Number.isInteger(interval) && interval >= 1000 && interval <= 3600000,
    'Use --interval-ms 1000 to 3600000.');
  const watch = command === 'watch';
  const stop = new AbortController();
  const { signal } = stop;
  process.once('SIGINT', () => stop.abort());
  process.once('SIGTERM', () => stop.abort());
  let previous, warning;
  if (watch) console.log('Watching for matching saves. Press Ctrl+C to stop.');
  do {
    try {
      const result = await sync({ city, dir, file, out, settle, previous, signal, watch });
      if (result) {
        console.log(report(result.status, result.manifest, result.skipped));
        previous = result.candidate;
      } else if (warning) console.log('Save available again. Snapshot unchanged.');
      warning = undefined;
    } catch (e) {
      if (signal.aborted) break;
      if (!watch) throw e;
      const message = formatError(e);
      if (message !== warning) console.warn(message + ' Retrying.');
      warning = message;
    }
    if (watch) await wait(interval, undefined, { signal }).catch(e => { if (!signal.aborted) throw e; });
  } while (watch && !signal.aborted);
}

main().catch(e => {
  console.error(formatError(e));
  process.exitCode = 1;
});
