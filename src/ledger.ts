/**
 * The projection ledger: `<grove-root>/.grove-herdr/projection.json`.
 *
 * A space's name, folder and labels are all things a person or an agent can change: an
 * unnamed space follows its first terminal's folder, `space.rename` renames it, and any
 * terminal can carry any label. The space id is the one stable handle. So the ledger is the
 * sole answer to "did grove-herdr create this space": Herdr is what the ledger is checked
 * against, never what ownership is read from. Nothing is adopted by its path.
 *
 * Writes are temp-file plus rename, after every single space.new, so a crash leaves the
 * ledger describing exactly what exists and a rerun completes the remainder.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { GroveHerdrError } from './errors.ts';

export const LEDGER_SCHEMA = 1;
export const LEDGER_DIR = '.grove-herdr';
export const LEDGER_FILE = 'projection.json';

export interface Ledger {
  schema: number;
  grove: string;
  /** Provenance: the herdr-app version that last projected. Not a lock. */
  herdr_app: string | null;
  /** The Herdr home whose window holds these spaces. Space ids mean nothing in another. */
  app_home: string | null;
  /** The Grove root's space, or null when none was created. */
  root_space_id: string | null;
  /** tree name -> space id. */
  trees: Record<string, string>;
}

export function ledgerPath(groveRoot: string): string {
  return join(groveRoot, LEDGER_DIR, LEDGER_FILE);
}

export function emptyLedger(groveName: string): Ledger {
  return { schema: LEDGER_SCHEMA, grove: groveName, herdr_app: null, app_home: null, root_space_id: null, trees: {} };
}

export function ledgerIds(l: Ledger): string[] {
  return [...(l.root_space_id ? [l.root_space_id] : []), ...Object.values(l.trees)];
}

export function readLedger(groveRoot: string): Ledger | null {
  const path = ledgerPath(groveRoot);
  if (!existsSync(path)) return null;
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (e) {
    throw new GroveHerdrError('E_LEDGER', 'the projection ledger could not be read', { path, cause: (e as Error).message });
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (e) {
    throw new GroveHerdrError('E_LEDGER', 'the projection ledger is not valid JSON', { path, cause: (e as Error).message });
  }
  const l = parsed as Partial<Ledger>;
  if (!l || typeof l !== 'object' || typeof l.schema !== 'number') {
    throw new GroveHerdrError('E_LEDGER', 'the projection ledger has no schema field', { path });
  }
  if (l.schema > LEDGER_SCHEMA) {
    throw new GroveHerdrError(
      'E_LEDGER',
      `the projection ledger was written by schema ${l.schema}, newer than this build understands (${LEDGER_SCHEMA})`,
      { path, ledger_schema: l.schema, supported_schema: LEDGER_SCHEMA },
    );
  }
  const trees = l.trees && typeof l.trees === 'object' && !Array.isArray(l.trees) ? l.trees : {};
  for (const [k, v] of Object.entries(trees)) {
    if (typeof v !== 'string' || v.length === 0) {
      throw new GroveHerdrError('E_LEDGER', `the projection ledger names no space id for tree ${k}`, { path, tree: k });
    }
  }
  return {
    schema: l.schema,
    grove: l.grove ?? '',
    herdr_app: l.herdr_app ?? null,
    app_home: l.app_home ?? null,
    root_space_id: typeof l.root_space_id === 'string' && l.root_space_id ? l.root_space_id : null,
    trees,
  };
}

/** Atomic: write a sibling temp file, then rename over the target. */
export function writeLedger(groveRoot: string, ledger: Ledger): void {
  const path = ledgerPath(groveRoot);
  const tmp = `${path}.${process.pid}.tmp`;
  try {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(tmp, `${JSON.stringify(ledger, null, 2)}\n`, 'utf8');
    renameSync(tmp, path);
  } catch (e) {
    try {
      if (existsSync(tmp)) unlinkSync(tmp);
    } catch {
      /* best effort */
    }
    throw new GroveHerdrError('E_LEDGER', 'the projection ledger could not be written', { path, cause: (e as Error).message });
  }
}

/** Remove projection ownership only after a caller has verified every planned close. */
export function forgetProjection(groveRoot: string): void {
  const path = dirname(ledgerPath(groveRoot));
  try {
    rmSync(path, { recursive: true, force: true });
  } catch (e) {
    throw new GroveHerdrError('E_LEDGER', 'the projection ledger could not be removed', { path, cause: (e as Error).message });
  }
}

/** Persists after every mutation, so a crash mid-run leaves the ledger matching the world. */
export class LedgerWriter {
  private readonly root: string;
  private ledger: Ledger;
  /** Every persisted state, in order. */
  readonly writes: Ledger[] = [];

  constructor(root: string, ledger: Ledger) {
    this.root = root;
    this.ledger = structuredClone(ledger);
  }

  current(): Ledger {
    return structuredClone(this.ledger);
  }

  private flush(): void {
    writeLedger(this.root, this.ledger);
    this.writes.push(structuredClone(this.ledger));
  }

  recordProvenance(p: { herdrApp: string | null; appHome: string }): void {
    if (this.ledger.herdr_app === p.herdrApp && this.ledger.app_home === p.appHome) return;
    this.ledger.herdr_app = p.herdrApp;
    this.ledger.app_home = p.appHome;
    this.flush();
  }

  recordRoot(spaceId: string): void {
    this.ledger.root_space_id = spaceId;
    this.flush();
  }

  dropRoot(): void {
    this.ledger.root_space_id = null;
    this.flush();
  }

  recordTree(tree: string, spaceId: string): void {
    this.ledger.trees[tree] = spaceId;
    this.flush();
  }

  dropTree(tree: string): void {
    delete this.ledger.trees[tree];
    this.flush();
  }

  clearProjection(): void {
    this.ledger.root_space_id = null;
    this.ledger.trees = {};
    this.flush();
  }
}
