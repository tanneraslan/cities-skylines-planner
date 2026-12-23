import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { delimiter, join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { verify } from '../../tools/saves/publish.mjs';
import { sync } from '../../tools/saves/sync.mjs';
import { choices, label, stored } from './cities.mjs';

const project = fileURLToPath(new URL('../../', import.meta.url));
const home = resolve(process.env.PLANNER_HOME || join(project, '.local'));
const demo = { home: join(home, 'windows-demo'), mode: 'demo' };

function dependencies() {
  const pnpm = (process.env.PATH || '').split(delimiter).some(dir =>
    ['pnpm.cmd', 'pnpm.exe', 'pnpm'].some(name => existsSync(join(dir, name))));
  const installed = existsSync(join(project, 'node_modules/lucide-static/icons/map.svg'))
    && existsSync(join(project, 'node_modules/zod/package.json'));
  if (!installed) {
    if (!pnpm) console.error('Install pnpm first. See https://pnpm.io/installation');
    console.error('From the planner folder run pnpm install --frozen-lockfile --ignore-scripts');
    return false;
  }
  if (!pnpm) console.log('pnpm is unavailable. The installed planner can run directly with Node.');
  return true;
}

async function choose() {
  const primary = await stored(home);
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  const ask = async question => (await prompt.question(question)).trim().toUpperCase();
  try {
    for (;;) {
      console.log('\nCities Skylines II Planner');
      if (primary?.city) {
        console.log('Current city  ' + label(primary.city));
        console.log('[Enter] Watch saves     [S] Open the last snapshot without watching');
      } else if (primary?.broken) {
        console.log('The current snapshot needs recovery. Other cities and the demo use separate folders.');
      }
      console.log('[R] Recent cities      [D] Demo      [Q] Quit');
      const key = await ask(primary?.city ? 'Choose [Enter to watch] > ' : 'Choose [Enter for recent cities] > ');
      if (key === 'Q') return null;
      if (key === 'D') return demo;
      if (primary?.city && (key === '' || key === 'S')) return { ...primary, mode: key ? 'snapshot' : 'live' };
      if (key !== 'R' && key !== '') continue;

      console.log('Reading local save metadata...');
      const { list, skipped, truncated } = await choices(home, primary);
      if (skipped) console.log('Some save metadata was unavailable. See docs/windows.md for other save locations.');
      if (truncated) console.log('Showing results from the first 10,000 save files.');
      if (!list.length) {
        console.log('No readable cities found. Save in the game first, or choose D to try the demo.');
        continue;
      }
      list.forEach((item, i) => console.log(
        String(i + 1).padStart(3) + '   ' + new Date(item.modified).toLocaleDateString() +
        '   ' + label(item.city) + (item.local ? '' : '   (saved snapshot only)')));
      console.log('Same-name saves are grouped by newest file. For separate timelines see docs/windows.md.');
      const number = await ask('City number [Enter to go back] > ');
      if (!/^[1-9]\d*$/.test(number)) continue;
      const choice = list[Number(number) - 1];
      if (choice) return { ...choice, mode: choice.local ? 'live' : 'snapshot' };
    }
  } finally { prompt.close(); }
}

function problem(e) {
  if (e.code === 'EADDRINUSE') return 'Port already in use. Stop the previous planner or use another PORT.';
  if (e.code === 'ERR_MODULE_NOT_FOUND') return 'Missing dependencies. See the install command in docs/windows.md.';
  if (e.code === 'EACCES' || e.code === 'EPERM') return 'Access denied. Use a writable local planner folder.';
  if (e.code === 'ENOSPC') return 'Not enough disk space. Free space and try again.';
  if (e.message?.includes('.planner-sync.lock')) return 'A sync lock exists. See the recovery steps in docs/windows.md.';
  if (/snapshot/i.test(e.message)) return 'Snapshot unavailable or damaged. See the recovery steps in docs/windows.md.';
  return 'Could not load the selected city. Check its saved revision and see docs/windows.md.';
}

function ready(url, openBrowser, log = console.log) {
  log('Open ' + url);
  log('Keep this window open. Press Enter or Ctrl+C here to stop the planner.');
  process.stdin.once('data', () => {
    process.stdin.pause();
    process.emit('SIGINT');
  }).resume();
  if (!openBrowser || process.platform !== 'win32') return;
  const exe = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'rundll32.exe');
  const browser = spawn(exe, ['url.dll,FileProtocolHandler', url], { windowsHide: true, stdio: 'ignore' });
  browser.on('error', () => log('Open the local link above in your browser.'));
}

async function launchLive(openBrowser) {
  // Run the same foreground entry as pnpm run live. Keep paths and game account
  // identifiers out of watcher warnings. Never put imported city names in argv.
  const args = process.argv, log = console.log, warn = console.warn;
  process.argv = args.slice(0, 2);
  console.warn = () => warn('Waiting for the next readable save. The last snapshot stays available.');
  console.log = (...parts) => {
    const match = /^Planner ready at (http:\/\/127\.0\.0\.1:\d+)\s/.exec(parts[0]);
    if (match) {
      log('Watching saved revisions.');
      queueMicrotask(() => ready(match[1], openBrowser, log));
    } else if (parts[0] === 'published') log('Loaded a new saved revision.');
  };
  try { await import('../live.mjs'); }
  finally {
    console.log = log;
    console.warn = warn;
    process.argv = args;
    process.stdin.pause();
  }
}

async function launchStatic(port, openBrowser) {
  const { makeServer } = await import('../../src/server.mjs');
  const server = makeServer();
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  const stop = () => { process.stdin.pause(); server.close(); };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  ready('http://127.0.0.1:' + server.address().port, openBrowser);
  await once(server, 'close');
}

async function run() {
  const { values } = parseArgs({ options: {
    check: { type: 'boolean' }, demo: { type: 'boolean' }, 'no-browser': { type: 'boolean' },
  } });
  if (!dependencies()) { process.exitCode = 1; return; }
  if (values.check) {
    await import('../../src/server.mjs');
    console.log('Planner runtime ready. No server or save scan started.');
    return;
  }
  const port = Number(process.env.PORT || 4173);
  if (!Number.isInteger(port) || (port !== 0 && port < 1024) || port > 65535) {
    console.error('Choose a PORT from 1024 to 65535, or remove the override.');
    process.exitCode = 1;
    return;
  }
  const choice = values.demo ? demo : await choose();
  if (!choice) return;
  // Only the launcher's own process sees these settings. No persistent config changes.
  process.env.PLANNER_HOME = choice.home;
  process.env.PLANNER_DEMO = choice.mode === 'demo' ? '1' : '0';
  process.env.PORT = String(port);
  const openBrowser = !values['no-browser'] && process.stdin.isTTY && process.stdout.isTTY;
  if (choice.mode !== 'demo') {
    const out = join(choice.home, 'city');
    if (!choice.saved) {
      console.log('Importing a stable save. The game files stay read-only.');
      await sync({ city: choice.city, out, watch: true });
    }
    const m = await verify(out);
    if (m.cityName !== choice.city) throw Error('Unexpected snapshot');
    if (choice.home !== home) console.log('Separate planner home   profiles/' + choice.home.split(/[\\/]/).at(-1));
  }
  if (choice.mode === 'live') await launchLive(openBrowser);
  else {
    console.log(choice.mode === 'demo' ? 'Isolated demo.' : 'Snapshot only. Watching is off.');
    await launchStatic(port, openBrowser);
  }
  console.log('Planner stopped.');
}

run().catch(error => {
  console.error(problem(error));
  process.exitCode = 1;
}).finally(() => {
  // Windows named pipes can otherwise hold a finished foreground process open.
  process.stdin.pause();
  process.stdin.unref?.();
});
