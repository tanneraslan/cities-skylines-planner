# Run the planner on Windows

The release ZIP is an unsigned, local x64 build. It contains a pinned Node runtime and production dependencies. Keep your existing workspace separate when testing the package. A fresh extraction cannot see an earlier planner history unless you point it at the correct planner home. See the [technical handoff](HANDOFF.md) for backup and recovery.

Open the project folder in File Explorer and double-click **Launch Planner.cmd**. A terminal stays open while the website runs. The launcher opens the default browser after the local server starts. If a tab does not appear, copy the printed link into a browser. The default address is [http://127.0.0.1:4173](http://127.0.0.1:4173).

| Choice | What happens |
| --- | --- |
| **Enter** | Watch the current city. With no current city, show recent cities |
| **R** | Read local save metadata and choose a city by number |
| **S** | Open the current snapshot with save watching off. Planner edits still persist |
| **D** | Open a separate fictional demo without scanning game saves |
| **Q** | Quit before starting the server |

**Stop** by pressing Enter or Ctrl+C in the terminal. Wait for the stopped message before moving or backing up the planner folder. Closing a browser tab leaves the server running. The launcher starts no Windows service or sign-in task. It needs no administrator access, changes no persistent environment settings and listens only on IPv4 loopback.

## First run and checks

Use a writable local project folder separate from the game installation and its Saves directory. Extract the complete Windows package before launching it. The launcher uses the included `runtime/node.exe` when present, with no system PATH change. A complete package with its dependencies works without a separate Node or pnpm installation.

For a source checkout, install [Node.js 24 LTS](https://nodejs.org/) and, if the dependencies are missing, [pnpm](https://pnpm.io/installation). Open a terminal in the project folder and run the following commands.

```powershell
pnpm install --frozen-lockfile --ignore-scripts
& '.\Launch Planner.cmd' --check
```

The check imports the website code without starting a server, reading your city or creating a database. The launcher does not install software. If pnpm is absent and dependencies are already installed, the launcher still works through Node. The watch mode uses the same [entry point](../scripts/live.mjs) as `pnpm run live`.

To run without opening a browser or to test a separate demo directly, use these commands individually. If you use only the bundled runtime, replace `node` in direct terminal commands with `.\runtime\node.exe`.

```powershell
node scripts/windows/launch.mjs --no-browser
node scripts/windows/launch.mjs --demo --no-browser
```

## City selection and private data

The recent-city menu scans `%USERPROFILE%\AppData\LocalLow\Colossal Order\Cities Skylines II\Saves` and up to three subfolder levels. It reads metadata from at most 10,000 save files. City names and dates appear only in the local menu. Avoid screen-sharing the menu if those names are sensitive. The menu omits account folders and file paths. A partial or unreadable file can be skipped. An available metadata entry does not guarantee a supported full save.

The newest file by modification time wins for each exact city name, including autosaves. Save the game to see updates. Live mode checks roughly every five seconds. A first import must succeed before the website opens. Existing sessions keep the last valid snapshot if the next save is incomplete. Choose **S** if you want to edit against the saved map while the game is unavailable.

- Your first chosen city uses `.local` by default. The existing current city remains the default when you choose another one.
- Additional cities use `.local/profiles/<id>`. The launcher prints the relative profile folder. Use **R** again to reopen it. A remembered profile with no local save can open from its stored snapshot.
- The isolated launcher demo has its own `.local/windows-demo` folder. An explicit `PLANNER_HOME` changes the root for this session, including its profiles and demo.
- Switching a browser session to another profile does not change which profile an existing MCP client uses. Set the client's `PLANNER_HOME` to the same folder before using agent edits. See the [MCP handoff](HANDOFF.md).
- Keep all of these folders private. Back up the full planner home after stopping the website and any connected agents. The history database and imported snapshots are separate from your game files.

For two timelines that use the same city name, or saves stored elsewhere, choose a dedicated planner home and point the live command at a single file. Replace the paths in this example with your own and run from a fresh PowerShell terminal. The override lasts only in that terminal and its children.

```powershell
$env:PLANNER_HOME = Join-Path $PWD '.local\second-timeline'
pnpm run live --file 'D:\Save copies\Example.cok'
```

Continue using that command for a specific timeline. The double-click watcher always searches the default Saves directory by city name. The launcher does not persist file or folder overrides.

## Recovery

| Symptom | What to do |
| --- | --- |
| The window reports missing Node or packages | Complete the first-run steps and reopen the launcher |
| The port is busy | Look for a planner terminal already running. Stop it with Enter. To use another port in a fresh terminal, set `$env:PORT = '4174'` and run the launcher there |
| No cities appear | Check the default Saves directory, save the game locally and wait for cloud files to finish downloading. Use the file-specific command for another folder |
| The latest save fails to load | Open the last known snapshot with **S**. Check the [save reader's supported format](../research/save-format.md). An older game patch or expanded terrain layout can require another decoder |
| A sync lock persists after a crash | Stop other watchers and inspect the PID in `city/.planner-sync.lock` under the affected home. Remove only that file once you know the writer has exited |
| A snapshot fails verification | Leave the damaged folder intact. Back up the whole home, import the authoritative save into a fresh home and confirm the map. If needed, use the site's plan JSON import to restore exported work |
| An alternate profile opens the wrong plan in an agent | Compare the launcher profile ID with the client's configured home and restart the client after correcting its configuration |

To verify an existing home, run `node tools/saves/cli.mjs verify --out .local/city` with the correct home path. To test the launcher itself, run `node --test scripts/windows/launcher.test.mjs`. The tests use temporary homes, synthetic city metadata, loopback ports and disabled browser launch. They exercise foreground startup and shutdown without opening a visible terminal or editing existing plans.
