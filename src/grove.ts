/**
 * The Grove reader.
 *
 * Grove is the source of truth for what Trees exist, and the Tree set is read off disk: no
 * subprocess, so `open`, `sync` and `status` work without the `grove` binary. The Tree
 * folders follow the workspace's `.grove/config.json` (`layout.groves`, `layout.trees`,
 * `conventions.tree`); with no config above the Grove root, Grove's defaults apply
 * (`<grove-root>/trees/<grove>@<repo>`). Folders that do not follow the naming convention
 * are reported and never projected.
 */

import { execFile } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import { GroveHerdrError } from './errors.ts';
import { LEDGER_DIR } from './ledger.ts';

const execFileAsync = promisify(execFile);

export interface Tree {
  /** Full Tree name, e.g. "feat-checkout@storefront-web". */
  name: string;
  /** The repo, used as the space name. */
  shortName: string;
  path: string;
}

export interface Grove {
  name: string;
  root: string;
  trees: Tree[];
  /** Folders where a Tree would be that do not follow the naming convention. */
  skipped: string[];
  /** The workspace config that decided the layout, or null for Grove's defaults. */
  config: string | null;
  /** Grove's record of this Grove (`.grove/groves/<grove>.json`): its state, or null when absent or unreadable. */
  record: string | null;
}

/** Grove's record of a Grove next to its workspace config: `active`, `archived`, or null. */
export function recordState(config: string | null, grove: string): string | null {
  if (!config) return null;
  try {
    const raw = JSON.parse(readFileSync(join(dirname(config), 'groves', `${grove}.json`), 'utf8')) as { kind?: unknown; name?: unknown; state?: unknown };
    return raw.kind === 'grove' && raw.name === grove && typeof raw.state === 'string' ? raw.state : null;
  } catch {
    return null;
  }
}

interface Layout {
  /** The Tree path below the Grove root, as segments: ["trees", "{tree}"]. */
  treeSuffix: string[];
  treeName: string;
  config: string | null;
}

const DEFAULT_LAYOUT: Layout = { treeSuffix: ['trees', '{tree}'], treeName: '{grove}@{repo}', config: null };
const token = (s: string) => /^\{([A-Za-z][A-Za-z0-9]*)\}$/.exec(s)?.[1] ?? null;
const segments = (p: string) => p.split('/').filter(Boolean);

/** The layout governing a Grove root: the nearest workspace config above it whose groves template matches. */
export function layoutFor(groveRoot: string): Layout {
  let dir = dirname(groveRoot);
  for (;;) {
    const config = join(dir, '.grove', 'config.json');
    if (existsSync(config)) {
      let raw: { layout?: { groves?: unknown; trees?: unknown }; conventions?: { tree?: unknown } };
      try {
        raw = JSON.parse(readFileSync(config, 'utf8'));
      } catch {
        return DEFAULT_LAYOUT;
      }
      const groves = segments(typeof raw.layout?.groves === 'string' ? raw.layout.groves : 'groves/{grove}');
      const trees = segments(typeof raw.layout?.trees === 'string' ? raw.layout.trees : 'groves/{grove}/trees/{tree}');
      const treeName = typeof raw.conventions?.tree === 'string' ? raw.conventions.tree : DEFAULT_LAYOUT.treeName;
      const rel = segments(groveRoot.slice(dir.length));
      const fits =
        rel.length === groves.length &&
        groves.every((s, i) => token(s) === 'grove' || s === rel[i]) &&
        trees.length > groves.length &&
        groves.every((s, i) => trees[i] === s);
      // A config whose groves template does not describe this folder says nothing about it.
      if (fits) return { treeSuffix: trees.slice(groves.length), treeName, config };
      return DEFAULT_LAYOUT;
    }
    const up = dirname(dir);
    if (up === dir) return DEFAULT_LAYOUT;
    dir = up;
  }
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The repo half of a Tree name under a naming template, or null when the name breaks it. */
export function repoFromTree(tree: string, grove: string, treeName: string): string | null {
  if (!treeName.includes('{repo}')) return tree;
  const pattern = treeName
    .split(/(\{grove\}|\{repo\})/)
    .map((p) => (p === '{grove}' ? escape(grove) : p === '{repo}' ? '(.+)' : escape(p)))
    .join('');
  return new RegExp(`^${pattern}$`).exec(tree)?.[1] ?? null;
}

function dirs(p: string): string[] {
  try {
    return readdirSync(p)
      .filter((e) => {
        try {
          return statSync(join(p, e)).isDirectory();
        } catch {
          return false;
        }
      })
      .sort();
  } catch {
    return [];
  }
}

export function readGroveFromDisk(groveRoot: string): Grove {
  const root = resolve(groveRoot);
  if (!existsSync(root)) {
    throw new GroveHerdrError('E_PRECONDITION', `the Grove root does not exist: ${root}`, { grove_root: root });
  }
  const name = basename(root);
  const layout = layoutFor(root);
  const top = layout.treeSuffix[0]!;
  // A directory is not a Grove just because it exists: a mistyped path must not project
  // a Grove named after whatever folder the person was in.
  const firstStatic = token(top) ? root : join(root, top);
  if (!existsSync(firstStatic) && !existsSync(join(root, LEDGER_DIR)) && layout.config === null) {
    throw new GroveHerdrError(
      'E_PRECONDITION',
      `${root} is not a Grove: it has no ${top}/ directory, no workspace config and no projection ledger`,
      { grove_root: root, expected: firstStatic },
      'pass the path of a Grove root, or run grove new to create one',
    );
  }

  const trees: Tree[] = [];
  const skipped: string[] = [];
  // Walk the suffix: static segments by name, token segments over every directory.
  const walk = (dir: string, i: number, values: Record<string, string>) => {
    if (i === layout.treeSuffix.length) {
      const tree = values.tree;
      if (!tree) return;
      // With {repo} in the path the name must still follow the convention: Grove names
      // the Tree from the repo, and anything else there is loose content.
      const named = repoFromTree(tree, name, layout.treeName);
      const repo = values.repo !== undefined ? (named === values.repo || !layout.treeName.includes('{repo}') ? values.repo : null) : named;
      if (!repo) {
        skipped.push(tree);
        return;
      }
      trees.push({ name: tree, shortName: repo, path: dir });
      return;
    }
    const seg = layout.treeSuffix[i]!;
    const t = token(seg);
    if (!t) {
      walk(join(dir, seg), i + 1, values);
      return;
    }
    for (const entry of dirs(dir)) {
      if (t === 'grove' && entry !== name) continue;
      walk(join(dir, entry), i + 1, { ...values, [t]: entry });
    }
  };
  walk(root, 0, { grove: name });
  trees.sort((a, b) => a.name.localeCompare(b.name));
  return { name, root, trees, skipped, config: layout.config, record: recordState(layout.config, name) };
}

export interface GroveAgent {
  name: string;
  available: boolean;
}

export interface GroveAgents {
  agents: GroveAgent[];
  /** The default agent where grove would run (a name), null for none, undefined when not said. */
  default: string | null | undefined;
}

export class GroveRunner {
  readonly bin: string;

  constructor(opts: { bin?: string } = {}) {
    this.bin = opts.bin ?? process.env.GROVE_BIN ?? 'grove';
  }

  /**
   * The agents defined for the Grove workspace containing `cwd`, or null when grove could
   * not answer. Failing to check is not evidence that the agent is missing, so null never
   * becomes a refusal. One case throws: an absolute GROVE_BIN that does not exist cannot
   * resolve differently in the terminal the agent runs in.
   */
  async listAgents(cwd: string): Promise<GroveAgents | null> {
    let stdout: string;
    try {
      const res = await execFileAsync(this.bin, ['--json', 'agent', 'ls'], { cwd, env: process.env, maxBuffer: 8 * 1024 * 1024 });
      stdout = res.stdout;
    } catch (e) {
      if ((e as { code?: string | number }).code === 'ENOENT' && isAbsolute(this.bin)) {
        throw new GroveHerdrError(
          'E_GROVE_FAILED',
          `the grove binary "${this.bin}" does not exist`,
          { bin: this.bin, args: ['--json', 'agent', 'ls'] },
          'fix GROVE_BIN, or unset it to resolve grove from PATH in the terminal',
        );
      }
      return null;
    }
    try {
      const parsed = JSON.parse(stdout.trim()) as { agents?: unknown; default?: unknown };
      if (!Array.isArray(parsed.agents)) return null;
      const agents = parsed.agents.flatMap((a) => {
        const o = a as Record<string, unknown>;
        return typeof o.name === 'string' ? [{ name: o.name, available: o.available !== false }] : [];
      });
      // `default` absent means this grove does not say; only an explicit null is "none".
      return { agents, default: typeof parsed.default === 'string' ? parsed.default : parsed.default === null ? null : undefined };
    } catch {
      return null;
    }
  }
}

/** True when `child` is `parent` or inside it. */
export function within(parent: string, child: string): boolean {
  return child === parent || child.startsWith(parent.endsWith(sep) ? parent : parent + sep);
}
