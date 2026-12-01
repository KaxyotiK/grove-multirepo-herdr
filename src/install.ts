/**
 * `grove-herdr install` / `uninstall`: put the two mods and a layout naming them into
 * Herdr's home, and take back exactly what was put there.
 *
 * Install never overwrites what it did not write: an existing mod folder or layout that its
 * manifest does not record, or a recorded file someone has since edited, is a refusal, and
 * every check runs before the first write. The layout is a file-level clone of `main` whose
 * `spaces` and `agents` blocks name the Grove mods; installing does not switch to it. Mods
 * with `"place": "none"` are not docked anywhere when Herdr first sees them, so installing
 * changes nothing on screen until the person switches layout.
 *
 * Uninstall removes only files whose content still matches what install wrote, and refuses
 * while the Grove layout is the one shown.
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GroveHerdrError } from './errors.ts';
import type { HerdrClient } from './herdr.ts';

export const MODS = ['grove-spaces', 'grove-agents'] as const;
export const MOD_FOR: Record<string, string> = { spaces: 'grove-spaces', agents: 'grove-agents' };
export const DEFAULT_LAYOUT = 'grove';
export const MANIFEST = join('.grove-herdr', 'install.json');

export interface Manifest {
  schema: 1;
  version: string;
  layout: string;
  cloned_from: { layout: string };
  /** app-home-relative path -> sha256 of what install wrote. */
  files: Record<string, string>;
}

export interface InstallReport {
  schema: 'grove-herdr.install/1';
  action: 'install' | 'uninstall';
  app_home: string;
  dry_run: boolean;
  wrote: string[];
  removed: string[];
  kept: string[];
  unchanged: string[];
  layout: string;
  next: string[];
}

const sha = (text: string | Buffer) => createHash('sha256').update(text).digest('hex');

/** The mods shipped with this package: <package>/mods. */
export function packagedModsDir(): string {
  return fileURLToPath(new URL('../mods/', import.meta.url));
}

function readManifest(home: string): Manifest | null {
  const p = join(home, MANIFEST);
  if (!existsSync(p)) return null;
  try {
    const m = JSON.parse(readFileSync(p, 'utf8')) as Manifest;
    if (m && typeof m.files === 'object') return m;
  } catch {
    /* fall through */
  }
  throw new GroveHerdrError('E_PRECONDITION', 'the grove-herdr install manifest is unreadable', { path: p }, 'inspect or remove it by hand, then retry');
}

/**
 * Point a layout's Spaces and Agents blocks at the Grove mods: `{ "mod": "spaces" }` and
 * `{ "mod": "agents" }` wherever they are, and whatever mod the block with id "agents" shows
 * (a personal layout may put its own agents variant there, as `lanes` does).
 */
export function groveLayout(source: unknown): { layout: unknown; replaced: string[] } {
  const replaced: string[] = [];
  const walk = (node: unknown, agentsBlock: boolean): unknown => {
    if (Array.isArray(node)) return node.map((n) => walk(n, false));
    if (!node || typeof node !== 'object') return node;
    const obj = node as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      if (k === 'mod' && typeof v === 'string' && (MOD_FOR[v] || agentsBlock)) {
        const role = MOD_FOR[v] ? v : 'agents';
        out[k] = MOD_FOR[role];
        replaced.push(role);
      } else if (k === 'content') out[k] = walk(v, obj.id === 'agents');
      else out[k] = walk(v, false);
    }
    return out;
  };
  return { layout: walk(source, false), replaced };
}

function plannedFiles(home: string, layoutName: string, from: string): Map<string, string> {
  const src = packagedModsDir();
  const files = new Map<string, string>();
  for (const mod of MODS) {
    const dir = join(src, mod);
    for (const f of readdirSync(dir).sort()) {
      const p = join(dir, f);
      // Herdr writes jsconfig.json and the .d.ts files into every mod folder it checks.
      if (!statSync(p).isFile() || f.startsWith('.') || f === 'jsconfig.json' || f.endsWith('.d.ts')) continue;
      files.set(join('mods', mod, f), readFileSync(p, 'utf8'));
    }
  }
  const mainPath = join(home, 'layouts', `${from}.json`);
  if (!existsSync(mainPath)) {
    throw new GroveHerdrError('E_PRECONDITION', `there is no layout "${from}" at ${mainPath}`, { app_home: home, from }, 'pass --from <layout> naming a file in layouts/, or open the Herdr app once so it writes its home');
  }
  let main: unknown;
  try {
    main = JSON.parse(readFileSync(mainPath, 'utf8'));
  } catch (e) {
    throw new GroveHerdrError('E_PRECONDITION', `the layout "${from}" is not valid JSON`, { path: mainPath, cause: (e as Error).message });
  }
  const { layout, replaced } = groveLayout(main);
  for (const name of Object.keys(MOD_FOR)) {
    if (!replaced.includes(name)) {
      throw new GroveHerdrError(
        'E_PRECONDITION',
        `the layout "${from}" has no ${name} block for grove-herdr to replace`,
        { path: mainPath, replaced },
        `clone a layout that shows the Spaces and Agents lists (--from main), or report it with the evidence`,
      );
    }
  }
  files.set(join('layouts', `${layoutName}.json`), `${JSON.stringify(layout, null, 2)}\n`);
  return files;
}

export function install(o: { home: string; layout?: string; from?: string; dryRun?: boolean; version: string }): InstallReport {
  const layoutName = o.layout ?? DEFAULT_LAYOUT;
  const from = o.from ?? 'main';
  if (from === layoutName || !/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(from)) {
    throw new GroveHerdrError('E_USAGE', `cannot clone the layout "${from}" as "${layoutName}"`, { from, layout: layoutName }, 'pass --from <an existing layout> different from --layout');
  }
  if (!/^[a-z0-9][a-z0-9-]*$/.test(layoutName) || ['main', 'terminals', 'win98', 'lanes'].includes(layoutName)) {
    throw new GroveHerdrError('E_USAGE', `"${layoutName}" cannot be the Grove layout's name`, { layout: layoutName }, 'pick a new lower-case name, e.g. --layout grove');
  }
  if (!existsSync(o.home)) {
    throw new GroveHerdrError('E_PRECONDITION', `Herdr's home ${o.home} does not exist`, { app_home: o.home }, 'open the Herdr app once, or set HERDR_APP_HOME');
  }
  const manifest = readManifest(o.home);
  if (manifest && manifest.layout !== layoutName) {
    throw new GroveHerdrError('E_PRECONDITION', `grove-herdr is installed with the layout "${manifest.layout}"`, { installed_layout: manifest.layout }, `run grove-herdr uninstall first, or pass --layout ${manifest.layout}`);
  }
  const files = plannedFiles(o.home, layoutName, from);
  const recorded = manifest?.files ?? {};

  // Every check before the first write.
  const conflicts: Array<{ path: string; why: string }> = [];
  for (const mod of MODS) {
    const dir = join(o.home, 'mods', mod);
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir)) {
      const rel = join('mods', mod, f);
      if (f.startsWith('.') || f === 'jsconfig.json' || f.endsWith('.d.ts')) continue; // Herdr writes these
      if (!(rel in recorded) && !files.has(rel)) conflicts.push({ path: rel, why: 'not written by grove-herdr' });
    }
  }
  const unchanged: string[] = [];
  const write: string[] = [];
  for (const [rel, text] of files) {
    const target = join(o.home, rel);
    if (!existsSync(target)) {
      write.push(rel);
      continue;
    }
    const current = sha(readFileSync(target));
    if (current === sha(text)) unchanged.push(rel);
    else if (recorded[rel] === current) write.push(rel);
    else conflicts.push({ path: rel, why: recorded[rel] ? 'edited since grove-herdr installed it' : 'not written by grove-herdr' });
  }
  if (conflicts.length > 0) {
    throw new GroveHerdrError(
      'E_PRECONDITION',
      `install would overwrite ${conflicts.length} file${conflicts.length === 1 ? '' : 's'} it does not own`,
      { app_home: o.home, conflicts },
      'move those files aside (or pass --layout <other-name> for a layout clash), then retry',
    );
  }

  if (!o.dryRun) {
    for (const rel of write) {
      const target = join(o.home, rel);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, files.get(rel)!, 'utf8');
    }
    const next: Manifest = {
      schema: 1,
      version: o.version,
      layout: layoutName,
      cloned_from: { layout: from },
      files: Object.fromEntries([...files].map(([rel, text]) => [rel, sha(text)])),
    };
    mkdirSync(dirname(join(o.home, MANIFEST)), { recursive: true });
    writeFileSync(join(o.home, MANIFEST), `${JSON.stringify(next, null, 2)}\n`, 'utf8');
  }
  return {
    schema: 'grove-herdr.install/1',
    action: 'install',
    app_home: o.home,
    dry_run: Boolean(o.dryRun),
    wrote: write,
    removed: [],
    kept: [],
    unchanged,
    layout: layoutName,
    next: [
      `herdr-app check ${join(o.home, 'mods', 'grove-spaces')}`,
      `herdr-app check ${join(o.home, 'mods', 'grove-agents')}`,
      `herdr-app do layout.switch --name ${layoutName}   # show the Grove sidebar; ctrl-shift-l switches back`,
      'ctrl-alt-shift-escape always restores the default layout',
    ],
  };
}

export async function uninstall(o: { home: string; dryRun?: boolean; client: HerdrClient }): Promise<InstallReport> {
  const manifest = readManifest(o.home);
  if (!manifest) {
    throw new GroveHerdrError('E_PRECONDITION', `grove-herdr is not installed in ${o.home}`, { app_home: o.home, manifest: join(o.home, MANIFEST) }, 'nothing to remove');
  }
  const shown = await o.client.shownLayout().catch(() => null);
  if (shown === manifest.layout) {
    throw new GroveHerdrError(
      'E_PRECONDITION',
      `the Grove layout "${manifest.layout}" is the one shown`,
      { shown_layout: shown },
      'switch away first (herdr-app do layout.switch --name main), then retry',
    );
  }
  const removed: string[] = [];
  const kept: string[] = [];
  for (const [rel, hash] of Object.entries(manifest.files)) {
    const target = join(o.home, rel);
    if (!existsSync(target)) continue;
    if (sha(readFileSync(target)) !== hash) {
      kept.push(rel);
      continue;
    }
    removed.push(rel);
    if (!o.dryRun) unlinkSync(target);
  }
  if (!o.dryRun) {
    for (const mod of MODS) {
      const dir = join(o.home, 'mods', mod);
      if (!existsSync(dir)) continue;
      // Herdr's own generated files in a mod folder go with it; anything else keeps it.
      const rest = readdirSync(dir).filter((f) => !(f === 'jsconfig.json' || f === 'gpui-kit.d.ts'));
      if (rest.length === 0) {
        for (const f of readdirSync(dir)) unlinkSync(join(dir, f));
        rmdirSync(dir);
      }
    }
    if (kept.length === 0) {
      unlinkSync(join(o.home, MANIFEST));
      try {
        rmdirSync(dirname(join(o.home, MANIFEST)));
      } catch {
        /* not empty: leave it */
      }
    } else {
      const next: Manifest = { ...manifest, files: Object.fromEntries(Object.entries(manifest.files).filter(([rel]) => kept.includes(rel))) };
      writeFileSync(join(o.home, MANIFEST), `${JSON.stringify(next, null, 2)}\n`, 'utf8');
    }
  }
  return {
    schema: 'grove-herdr.install/1',
    action: 'uninstall',
    app_home: o.home,
    dry_run: Boolean(o.dryRun),
    wrote: [],
    removed,
    kept,
    unchanged: [],
    layout: manifest.layout,
    next: kept.length ? [`edited files were kept: ${kept.join(', ')}`] : [],
  };
}

export function renderInstall(r: InstallReport, json: boolean): string {
  if (json) return `${JSON.stringify(r, null, 2)}\n`;
  const lines = [`${r.action}${r.dry_run ? ' (dry run)' : ''} in ${r.app_home}`];
  for (const f of r.wrote) lines.push(`  ${r.dry_run ? 'would write' : 'wrote'}   ${f}`);
  for (const f of r.unchanged) lines.push(`  unchanged ${f}`);
  for (const f of r.removed) lines.push(`  ${r.dry_run ? 'would remove' : 'removed'} ${f}`);
  for (const f of r.kept) lines.push(`  kept (edited) ${f}`);
  if (r.next.length) {
    lines.push('', 'next:');
    for (const n of r.next) lines.push(`  ${n}`);
  }
  return `${lines.join('\n')}\n`;
}
