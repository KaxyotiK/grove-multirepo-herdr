// A Grove workspace on disk plus a fake Herdr, for driving the built CLI offline.

import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CLI = new URL('../../dist/cli.js', import.meta.url).pathname;
const FAKE = new URL('./fake-herdr.mjs', import.meta.url).pathname;

export interface World {
  dir: string;
  workspace: string;
  groveRoot: string;
  appHome: string;
  statePath: string;
  env: NodeJS.ProcessEnv;
  state(): any;
  setState(patch: Record<string, unknown>): void;
  run(...args: string[]): { status: number | null; stdout: string; stderr: string; json: any };
  ledger(): any;
  mutations(): string[][];
}

export function makeWorld(opts: { grove?: string; repos?: string[]; config?: Record<string, unknown> | null; agents?: unknown; record?: boolean } = {}): World {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'grove-herdr-')));
  const grove = opts.grove ?? 'thing';
  const workspace = join(dir, 'ws');
  const groveRoot = join(workspace, 'groves', grove);
  for (const repo of opts.repos ?? ['frontend', 'backend']) mkdirSync(join(groveRoot, 'trees', `${grove}@${repo}`), { recursive: true });
  mkdirSync(groveRoot, { recursive: true });
  if (opts.config !== null) {
    mkdirSync(join(workspace, '.grove'), { recursive: true });
    writeFileSync(
      join(workspace, '.grove', 'config.json'),
      JSON.stringify(opts.config ?? { kind: 'workspace', layout: { groves: 'groves/{grove}', trees: 'groves/{grove}/trees/{tree}' }, conventions: { tree: '{grove}@{repo}' } }),
    );
  }
  if (opts.config !== null && opts.record !== false) {
    mkdirSync(join(workspace, '.grove', 'groves'), { recursive: true });
    writeFileSync(join(workspace, '.grove', 'groves', `${grove}.json`), JSON.stringify({ kind: 'grove', name: grove, state: 'active', treeOrder: [] }));
  }
  const appHome = join(dir, 'herdr-home');
  mkdirSync(join(appHome, 'layouts'), { recursive: true });
  writeFileSync(
    join(appHome, 'layouts', 'main.json'),
    JSON.stringify({ id: 'root', type: 'row', children: [{ id: 'sidebar', type: 'column', children: [{ id: 'spaces', type: 'block', content: { mod: 'spaces' } }, { id: 'agents', type: 'block', content: { mod: 'agents' } }] }, { id: 'tabs', type: 'block', content: { mod: 'tabs' } }] }, null, 2),
  );
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  const statePath = join(dir, 'herdr-state.json');
  writeFileSync(statePath, JSON.stringify({ version: '0.1.18', spaces: [], log: [] }));
  for (const [name, role] of [['herdr-app', 'app'], ['hc', 'hc']] as const) {
    writeFileSync(join(bin, name), `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" ${role} "$@"\n`);
    chmodSync(join(bin, name), 0o755);
  }
  // A grove that answers only `grove --json agent ls`.
  writeFileSync(
    join(bin, 'grove'),
    `#!/bin/sh\nif [ "$2" = agent ] && [ "$3" = ls ]; then echo '${JSON.stringify(opts.agents ?? { agents: [{ name: 'claude', available: true }], default: 'claude' })}'; exit 0; fi\nexit 9\n`,
  );
  chmodSync(join(bin, 'grove'), 0o755);
  const env = {
    ...process.env,
    HERDR_APP_HOME: appHome,
    GROVE_HERDR_APP_BIN: join(bin, 'herdr-app'),
    GROVE_HERDR_HC_BIN: join(bin, 'hc'),
    GROVE_BIN: join(bin, 'grove'),
    FAKE_HERDR_STATE: statePath,
  };
  const w: World = {
    dir,
    workspace,
    groveRoot,
    appHome,
    statePath,
    env,
    state: () => JSON.parse(readFileSync(statePath, 'utf8')),
    setState: (patch) => writeFileSync(statePath, JSON.stringify({ ...w.state(), ...patch })),
    run: (...args) => {
      const r = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', env, cwd: dir });
      let json: any = null;
      try {
        json = JSON.parse(r.stdout || r.stderr);
      } catch {
        /* not JSON */
      }
      return { status: r.status, stdout: r.stdout, stderr: r.stderr, json };
    },
    ledger: () => {
      try {
        return JSON.parse(readFileSync(join(groveRoot, '.grove-herdr', 'projection.json'), 'utf8'));
      } catch {
        return null;
      }
    },
    mutations: () => w.state().log.filter((c: string[]) => c[0] === 'app' && c[1] === 'do'),
  };
  return w;
}

/** A space someone opened by hand. */
export function handSpace(w: World, id: string, folder: string, name = 'by hand') {
  const s = w.state();
  s.spaces.push({ id, name, folder, machine: null, active: false, tabs: [{ id: `tb-${id}`, name: '1', terminals: [] }] });
  w.setState({ spaces: s.spaces });
}
