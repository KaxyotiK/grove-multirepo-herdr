/**
 * The classifier.
 *
 * One classifier produces one item list and one action list. `status` prints them,
 * `sync --dry-run` prints them, and `sync` executes them; the renderers compute nothing of
 * their own, so the renderings and the execution cannot drift apart.
 *
 * Herdr has no groups: the Grove root space and its Tree spaces are nested by the
 * grove-spaces mod from their folders. So there is no `detached` here, only whether each
 * ledgered space is live.
 */

import type { HerdrSpace } from './herdr.ts';
import type { Grove, Tree } from './grove.ts';
import type { Ledger } from './ledger.ts';
import { realpathQuiet, resolveWorktree } from './git.ts';
import { within } from './grove.ts';

export type Classification = 'present' | 'missing' | 'stale' | 'closed' | 'foreign' | 'ignore';
export type Role = 'root' | 'tree';
export type Reason =
  | 'live'
  | 'space_not_found'
  | 'never_projected'
  | 'tree_removed'
  | 'projection_closed'
  | 'not_in_ledger'
  | 'unrelated';
export type ActionOp = 'space.create' | 'space.close';

export interface Action {
  op: ActionOp;
  role: Role;
  tree: string | null;
  space_id: string | null;
  destructive: boolean;
  reason: Reason;
}

export interface Item {
  classification: Classification;
  role: Role | null;
  tree: string | null;
  path: string | null;
  space_id: string | null;
  space_name: string | null;
  owned: boolean;
  folder: string | null;
  resolved_worktree: string | null;
  reason: Reason;
}

export interface Plan {
  items: Item[];
  actions: Action[];
  summary: Record<Classification, number>;
}

export interface ClassifyInput {
  grove: Grove;
  ledger: Ledger | null;
  spaces: HerdrSpace[];
  /** Create a space at the Grove root (the lead agent's home). Default true. */
  root?: boolean;
}

export function classify(input: ClassifyInput): Plan {
  const { grove, spaces } = input;
  const ledger = input.ledger;
  const wantRoot = input.root ?? true;
  const ledgerTrees = ledger?.trees ?? {};
  const byId = new Map(spaces.map((s) => [s.id, s]));
  const items: Item[] = [];
  const actions: Action[] = [];
  const claimed = new Set<string>();

  // 1. The Grove root's space, by the ledger.
  const rootId = ledger?.root_space_id ?? null;
  if (rootId && byId.has(rootId)) {
    claimed.add(rootId);
    items.push(spaceItem('present', 'root', null, grove.root, byId.get(rootId)!, true, 'live'));
  } else if (wantRoot || rootId) {
    const reason: Reason = rootId ? 'space_not_found' : 'never_projected';
    items.push(absentItem('root', null, grove.root, rootId !== null, reason));
    if (wantRoot) actions.push({ op: 'space.create', role: 'root', tree: null, space_id: null, destructive: false, reason });
  }

  // 2. Trees Grove knows about, keyed by the ledger. The ledger is the only ownership test.
  for (const tree of grove.trees) {
    const id = ledgerTrees[tree.name];
    if (id && byId.has(id)) {
      claimed.add(id);
      items.push(spaceItem('present', 'tree', tree.name, tree.path, byId.get(id)!, true, 'live'));
      continue;
    }
    const reason: Reason = id ? 'space_not_found' : 'never_projected';
    items.push(absentItem('tree', tree.name, tree.path, id !== undefined, reason));
    actions.push({ op: 'space.create', role: 'tree', tree: tree.name, space_id: null, destructive: false, reason });
  }

  // 3. Ledger rows whose Tree is gone from disk: stale, closed only under the flag.
  const onDisk = new Set(grove.trees.map((t) => t.name));
  for (const [treeName, id] of Object.entries(ledgerTrees)) {
    if (onDisk.has(treeName) || !byId.has(id)) continue; // closed by hand: sync drops the row
    claimed.add(id);
    items.push(spaceItem('stale', 'tree', treeName, null, byId.get(id)!, true, 'tree_removed'));
    actions.push({ op: 'space.close', role: 'tree', tree: treeName, space_id: id, destructive: true, reason: 'tree_removed' });
  }

  // 4. Every other space: never ours, never touched, only reported. One at a Tree or the
  //    Grove root is `foreign`: being in the right place is not evidence of being ours.
  const rootReal = realpathQuiet(grove.root);
  const trees: Array<{ real: string; tree: Tree }> = grove.trees.map((t) => ({ real: realpathQuiet(t.path) ?? t.path, tree: t }));
  for (const s of spaces) {
    if (claimed.has(s.id)) continue;
    const real = realpathQuiet(s.folder);
    const worktree = resolveWorktree(s.folder);
    const related = trees.find((t) => (worktree && worktree === t.real) || (real && within(t.real, real)))?.tree ?? null;
    const atRoot = !related && rootReal !== null && real !== null && within(rootReal, real);
    if (related || atRoot) {
      items.push({
        classification: 'foreign',
        role: related ? 'tree' : 'root',
        tree: related?.name ?? null,
        path: related?.path ?? grove.root,
        space_id: s.id,
        space_name: s.name,
        owned: false,
        folder: s.folder,
        resolved_worktree: worktree,
        reason: 'not_in_ledger',
      });
    } else {
      items.push({
        classification: 'ignore',
        role: null,
        tree: null,
        path: null,
        space_id: s.id,
        space_name: s.name,
        owned: false,
        folder: s.folder,
        resolved_worktree: worktree,
        reason: 'unrelated',
      });
    }
  }

  return { items, actions, summary: summarise(items) };
}

function spaceItem(c: Classification, role: Role, tree: string | null, path: string | null, s: HerdrSpace, owned: boolean, reason: Reason): Item {
  return {
    classification: c,
    role,
    tree,
    path,
    space_id: s.id,
    space_name: s.name,
    owned,
    folder: s.folder,
    resolved_worktree: resolveWorktree(s.folder),
    reason,
  };
}

function absentItem(role: Role, tree: string | null, path: string, owned: boolean, reason: Reason): Item {
  return { classification: 'missing', role, tree, path, space_id: null, space_name: null, owned, folder: null, resolved_worktree: null, reason };
}

export function summarise(items: Item[]): Record<Classification, number> {
  const s: Record<Classification, number> = { present: 0, missing: 0, stale: 0, closed: 0, foreign: 0, ignore: 0 };
  for (const i of items) s[i.classification] += 1;
  return s;
}

export function destructiveActions(actions: Action[]): Action[] {
  return actions.filter((a) => a.destructive);
}
