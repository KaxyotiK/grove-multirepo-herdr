/**
 * The Herdr adapter: the only module that runs `herdr-app` or `hc`.
 *
 * It speaks the new Herdr (the desktop app `herdr-app` on herdr-core `hc`), never the older
 * `herdr` 0.9.x multiplexer. Structure changes go through `herdr-app do <command> <json>`,
 * always with `focus: false` so a projection never moves the person off what they are
 * looking at. Arguments are passed as one JSON object, so a Tree name can never be read as
 * a flag and `focus` stays a boolean.
 *
 * Every call is journaled; `status` asserts afterwards that it issued no mutating command.
 */

import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { GroveHerdrError } from './errors.ts';

export const MINIMUM_HERDR_APP = '0.1.18';
/** Commands and the arguments grove-herdr passes to them. */
export const REQUIRED_COMMANDS: Record<string, string[]> = {
  'space.new': ['name', 'folder', 'focus'],
  'space.close': ['id', 'confirmed'],
  'tab.new': ['name', 'space', 'folder', 'argv', 'focus'],
};
export const CLOSE_COMMANDS = ['space.close'];

export interface HerdrTerminal {
  terminal: string;
  pane: string | null;
  status: string | null;
  app: string | null;
}

export interface HerdrTab {
  id: string;
  name: string;
  terminals: HerdrTerminal[];
}

export interface HerdrSpace {
  id: string;
  name: string;
  folder: string;
  machine: string | null;
  tabs: HerdrTab[];
}

export interface HerdrCall {
  bin: 'herdr-app' | 'hc';
  args: string[];
  mutating: boolean;
}

interface ExecResult {
  code: number;
  stdout: string;
  stderr: string;
  missing: boolean;
}

function run(bin: string, args: string[], timeoutMs: number): Promise<ExecResult> {
  return new Promise((done) => {
    execFile(bin, args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, timeout: timeoutMs }, (err, stdout, stderr) => {
      const e = err as (NodeJS.ErrnoException & { code?: string | number }) | null;
      done({
        code: e ? (typeof e.code === 'number' ? e.code : 1) : 0,
        stdout: stdout ?? '',
        stderr: stderr ?? '',
        missing: e?.code === 'ENOENT',
      });
    });
  });
}

/** Herdr's home: HERDR_APP_HOME, else ~/.config/herdr-app. */
export function appHome(env: NodeJS.ProcessEnv = process.env): string {
  return resolve(env.HERDR_APP_HOME || join(homedir(), '.config', 'herdr-app'));
}

export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.split('.').map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

export class HerdrClient {
  readonly appBin: string;
  readonly hcBin: string;
  readonly journal: HerdrCall[] = [];

  constructor(opts: { appBin?: string; hcBin?: string } = {}) {
    this.appBin = opts.appBin ?? process.env.GROVE_HERDR_APP_BIN ?? 'herdr-app';
    this.hcBin = opts.hcBin ?? process.env.GROVE_HERDR_HC_BIN ?? 'hc';
  }

  private async app(args: string[], mutating: boolean, timeoutMs = 30000): Promise<ExecResult> {
    this.journal.push({ bin: 'herdr-app', args, mutating });
    const r = await run(this.appBin, args, timeoutMs);
    if (r.missing) {
      throw new GroveHerdrError(
        'E_HERDR_UNAVAILABLE',
        `the herdr-app command "${this.appBin}" is not on PATH`,
        { bin: this.appBin },
        'install the Herdr app (herdr-app), or set GROVE_HERDR_APP_BIN to its path',
      );
    }
    return r;
  }

  /** "0.1.18" from `herdr-app --version`. */
  async version(): Promise<string> {
    const r = await this.app(['--version'], false);
    const m = /(\d+\.\d+\.\d+)/.exec(r.stdout);
    if (r.code !== 0 || !m) {
      throw new GroveHerdrError('E_HERDR_COMMAND', 'herdr-app --version gave no version', {
        exit_code: r.code,
        stdout: r.stdout.trim().slice(0, 500),
        stderr: r.stderr.trim().slice(0, 500),
      });
    }
    return m[1]!;
  }

  /** Every app command and its argument names (works without an open window). */
  async commands(): Promise<Map<string, string[]>> {
    const r = await this.app(['commands'], false);
    try {
      const list = JSON.parse(r.stdout) as Array<{ name: string; args?: Array<{ name: string }> }>;
      return new Map(list.map((c) => [c.name, (c.args ?? []).map((a) => a.name)]));
    } catch {
      throw new GroveHerdrError('E_HERDR_COMMAND', 'herdr-app commands did not print its command list', {
        exit_code: r.code,
        stdout: r.stdout.trim().slice(0, 500),
      });
    }
  }

  /** The spaces of the open window. Refuses when no window answers. */
  async listSpaces(): Promise<HerdrSpace[]> {
    const r = await this.app(['ls'], false);
    let parsed: { spaces?: unknown; error?: unknown };
    try {
      parsed = JSON.parse(r.stdout);
    } catch {
      parsed = {};
    }
    if (r.code !== 0 || !Array.isArray(parsed.spaces)) {
      throw new GroveHerdrError(
        'E_HERDR_UNAVAILABLE',
        'herdr-app ls got no answer from a Herdr window',
        {
          exit_code: r.code,
          error: typeof parsed.error === 'string' ? parsed.error : null,
          stderr: r.stderr.trim().slice(0, 500) || null,
          app_home: appHome(),
        },
      );
    }
    return (parsed.spaces as Array<Record<string, unknown>>).map((s) => ({
      id: String(s.id),
      name: typeof s.name === 'string' ? s.name : '',
      folder: typeof s.folder === 'string' ? s.folder : '',
      machine: typeof s.machine === 'string' ? s.machine : null,
      tabs: Array.isArray(s.tabs)
        ? (s.tabs as Array<Record<string, unknown>>).map((t) => ({
            id: String(t.id),
            name: typeof t.name === 'string' ? t.name : '',
            terminals: Array.isArray(t.terminals)
              ? (t.terminals as Array<Record<string, unknown>>).map((x) => ({
                  terminal: String(x.terminal),
                  pane: typeof x.pane === 'string' ? x.pane : null,
                  status: typeof x.status === 'string' ? x.status : null,
                  app: typeof x.app === 'string' ? x.app : null,
                }))
              : [],
          }))
        : [],
    }));
  }

  /** `herdr-app do <command> <json>`: what the command made, or a refusal. */
  async do(command: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
    const r = await this.app(['do', command, JSON.stringify(args)], true);
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(r.stdout || '{}');
    } catch {
      parsed = {};
    }
    if (r.code !== 0 || typeof parsed.error === 'string') {
      const error = typeof parsed.error === 'string' ? parsed.error : r.stderr.trim() || r.stdout.trim();
      throw new GroveHerdrError('E_HERDR_COMMAND', `herdr-app do ${command} failed: ${error || `exit ${r.code}`}`, {
        command,
        args,
        exit_code: r.code,
        error: error || null,
      });
    }
    return parsed;
  }

  async newSpace(p: { name: string; folder: string }): Promise<{ space: string; tab: string | null; terminal: string | null }> {
    const out = await this.do('space.new', { name: p.name, folder: p.folder, focus: false });
    if (typeof out.space !== 'string' || !out.space) {
      throw new GroveHerdrError('E_HERDR_COMMAND', 'space.new reported no space id', { result: out, folder: p.folder });
    }
    return {
      space: out.space,
      tab: typeof out.tab === 'string' ? out.tab : null,
      terminal: typeof out.terminal === 'string' ? out.terminal : null,
    };
  }

  async closeSpace(id: string): Promise<void> {
    await this.do('space.close', { id, confirmed: true });
  }

  async newTab(p: { space: string; name: string; folder: string; argv: string[] }): Promise<{ space: string; tab: string | null; terminal: string | null }> {
    const out = await this.do('tab.new', { space: p.space, name: p.name, folder: p.folder, argv: p.argv, focus: false });
    return {
      space: typeof out.space === 'string' ? out.space : p.space,
      tab: typeof out.tab === 'string' ? out.tab : null,
      terminal: typeof out.terminal === 'string' ? out.terminal : null,
    };
  }

  /** The shown layout's name, or null when no window answers. Read-only. */
  async shownLayout(): Promise<string | null> {
    const r = await this.app(['status'], false);
    try {
      const s = JSON.parse(r.stdout) as { layout?: unknown };
      return r.code === 0 && typeof s.layout === 'string' ? s.layout : null;
    } catch {
      return null;
    }
  }

  /** `hc wait <t>`: until the agent stops working or exits (hc's own timeout applies). */
  async wait(terminal: string, timeoutSeconds?: number): Promise<Record<string, unknown>> {
    const args = ['wait', terminal, '--json', ...(timeoutSeconds ? ['--timeout', String(timeoutSeconds)] : [])];
    this.journal.push({ bin: 'hc', args, mutating: false });
    const r = await run(this.hcBin, args, 0);
    if (r.missing) {
      throw new GroveHerdrError('E_HERDR_UNAVAILABLE', `the hc command "${this.hcBin}" is not on PATH`, { bin: this.hcBin }, 'install herdr-core (hc), or set GROVE_HERDR_HC_BIN');
    }
    try {
      return JSON.parse(r.stdout) as Record<string, unknown>;
    } catch {
      throw new GroveHerdrError('E_HERDR_COMMAND', `hc wait ${terminal} failed`, {
        exit_code: r.code,
        stdout: r.stdout.trim().slice(0, 500),
        stderr: r.stderr.trim().slice(0, 500),
      });
    }
  }

  mutations(): HerdrCall[] {
    return this.journal.filter((c) => c.mutating);
  }
}

/** Version and command checks, before any space is read or made. */
export async function checkCapability(
  client: HerdrClient,
  required: readonly string[] = Object.keys(REQUIRED_COMMANDS),
): Promise<{ version: string; warnings: string[] }> {
  const version = await client.version();
  if (compareVersions(version, MINIMUM_HERDR_APP) < 0) {
    throw new GroveHerdrError('E_HERDR_INCOMPATIBLE', `herdr-app ${version} is below the minimum ${MINIMUM_HERDR_APP}`, {
      observed: version,
      minimum: MINIMUM_HERDR_APP,
    });
  }
  const commands = await client.commands();
  const missing: string[] = [];
  for (const name of required) {
    const args = commands.get(name);
    if (!args) {
      missing.push(name);
      continue;
    }
    for (const a of REQUIRED_COMMANDS[name] ?? []) if (!args.includes(a)) missing.push(`${name} --${a}`);
  }
  if (missing.length > 0) {
    throw new GroveHerdrError('E_HERDR_INCOMPATIBLE', `this herdr-app does not offer ${missing.join(', ')}`, {
      observed: version,
      missing,
    });
  }
  return { version, warnings: [] };
}
