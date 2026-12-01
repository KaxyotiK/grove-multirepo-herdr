/**
 * The engine: one observe pass shared by status, sync --dry-run and sync, one executor for
 * the classifier's actions, the close path, and the agent launch.
 */

import { classify, summarise, type Action, type Plan } from './classify.ts';
import { GroveHerdrError } from './errors.ts';
import { readGroveFromDisk, type Grove, type Tree } from './grove.ts';
import { appHome, checkCapability, CLOSE_COMMANDS, MINIMUM_HERDR_APP, type HerdrClient } from './herdr.ts';
import { emptyLedger, forgetProjection, LedgerWriter, ledgerIds, ledgerPath, readLedger, type Ledger } from './ledger.ts';
import type { Launch, Report } from './render.ts';

export interface Observation {
  grove: Grove;
  ledger: Ledger | null;
  plan: Plan;
  report: Report;
  version: string;
  appHome: string;
}

export interface ObserveOptions {
  groveRoot: string;
  client: HerdrClient;
  mutating: boolean;
  root?: boolean;
}

function baseReport(grove: Grove, ledger: Ledger | null, version: string, home: string, plan: Plan, warnings: string[]): Report {
  return {
    grove: { name: grove.name, root: grove.root, layout_config: grove.config },
    herdr: { app_version: version, minimum: MINIMUM_HERDR_APP, app_home: home },
    ledger: { present: ledger !== null, path: ledgerPath(grove.root), schema: ledger?.schema ?? null, herdr_app: ledger?.herdr_app ?? null },
    plan,
    warnings: [
      ...warnings,
      ...(grove.record === 'active'
        ? []
        : [
            grove.config === null
              ? 'no Grove workspace config (.grove/config.json) above this Grove, so the Grove sidebar will not show it as a Grove'
              : `Grove has ${grove.record ? `a ${grove.record}` : 'no'} record of this Grove (.grove/groves/${grove.name}.json), so the Grove sidebar will not show it as a Grove`,
          ]),
      ...(grove.skipped.length > 0
        ? [`${grove.skipped.length} folder${grove.skipped.length === 1 ? '' : 's'} where a Tree would be ${grove.skipped.length === 1 ? 'does' : 'do'} not follow the Tree naming convention and ${grove.skipped.length === 1 ? 'was' : 'were'} not projected: ${grove.skipped.join(', ')}`]
        : []),
    ],
  };
}

/**
 * Space ids belong to one Herdr home's window. A ledger written against another home names
 * spaces this window cannot see, and projecting here would record new ids over the only
 * record of the old ones. Refuse instead.
 */
function assertSameHome(ledger: Ledger | null, home: string, groveRoot: string): void {
  if (!ledger || !ledger.app_home || ledger.app_home === home || ledgerIds(ledger).length === 0) return;
  throw new GroveHerdrError(
    'E_PRECONDITION',
    `this Grove is projected into the Herdr home ${ledger.app_home}, not ${home}`,
    { recorded_app_home: ledger.app_home, app_home: home, ledger: ledgerPath(groveRoot) },
    `set HERDR_APP_HOME=${ledger.app_home} to work with that window, or run grove-herdr close there first`,
  );
}

export async function observe(opts: ObserveOptions): Promise<Observation> {
  const grove = readGroveFromDisk(opts.groveRoot);
  const ledger = readLedger(grove.root);
  const home = appHome();
  if (opts.mutating) assertSameHome(ledger, home, grove.root);
  const { version, warnings } = await checkCapability(opts.client);
  const spaces = await opts.client.listSpaces();
  const plan = classify({ grove, ledger, spaces, root: opts.root ?? true });
  return { grove, ledger, plan, version, appHome: home, report: baseReport(grove, ledger, version, home, plan, warnings) };
}

export interface ApplyOptions {
  client: HerdrClient;
  allowDestructive: boolean;
}

/**
 * Execute the classifier's actions: the Grove root's space first, then one space per Tree,
 * each followed at once by its ledger row. Destruction only under the flag, and never the
 * Grove root's space.
 */
export async function apply(obs: Observation, opts: ApplyOptions): Promise<Action[]> {
  const { grove, plan } = obs;
  const writer = new LedgerWriter(grove.root, obs.ledger ?? emptyLedger(grove.name));
  const applied: Action[] = [];
  writer.recordProvenance({ herdrApp: obs.version, appHome: obs.appHome });

  const creates = plan.actions.filter((a) => a.op === 'space.create');
  for (const a of [...creates.filter((c) => c.role === 'root'), ...creates.filter((c) => c.role === 'tree')]) {
    if (a.role === 'root') {
      const made = await opts.client.newSpace({ name: grove.name, folder: grove.root });
      writer.recordRoot(made.space);
      applied.push({ ...a, space_id: made.space });
      continue;
    }
    const tree = grove.trees.find((t) => t.name === a.tree);
    if (!tree) continue;
    const made = await opts.client.newSpace({ name: tree.shortName, folder: tree.path });
    writer.recordTree(tree.name, made.space);
    applied.push({ ...a, space_id: made.space });
  }

  if (opts.allowDestructive) {
    for (const a of plan.actions) {
      if (!a.destructive || !a.space_id || a.role !== 'tree') continue;
      if (a.space_id === writer.current().root_space_id) continue;
      await opts.client.closeSpace(a.space_id);
      if (a.tree) writer.dropTree(a.tree);
      applied.push(a);
    }
  }

  // A ledger row whose space the person closed by hand: drop it, quietly.
  const live = new Set((await opts.client.listSpaces()).map((s) => s.id));
  const now = writer.current();
  for (const [tree, id] of Object.entries(now.trees)) if (!live.has(id)) writer.dropTree(tree);
  if (now.root_space_id && !live.has(now.root_space_id)) writer.dropRoot();
  return applied;
}

export interface CloseOptions {
  groveRoot: string;
  client: HerdrClient;
  forget?: boolean;
  dryRun?: boolean;
}

/**
 * Close exactly the spaces the ledger names, Trees before the Grove root, then verify their
 * absence before clearing ownership. Spaces the ledger does not name are never touched.
 */
export async function closeProjection(opts: CloseOptions): Promise<Report> {
  const grove = readGroveFromDisk(opts.groveRoot);
  const ledger = readLedger(grove.root);
  if (!ledger) {
    throw new GroveHerdrError(
      'E_PRECONDITION',
      `grove ${grove.name} has no projection ledger to close`,
      { grove_root: grove.root, ledger: ledgerPath(grove.root) },
      'run grove-herdr status to inspect the Grove before closing it',
    );
  }
  const home = appHome();
  assertSameHome(ledger, home, grove.root);
  const { version, warnings } = await checkCapability(opts.client, CLOSE_COMMANDS);
  const before = new Map((await opts.client.listSpaces()).map((s) => [s.id, s]));

  const items: Plan['items'] = [];
  const actions: Action[] = [];
  for (const [tree, id] of Object.entries(ledger.trees)) {
    const s = before.get(id);
    const onDisk = grove.trees.find((t) => t.name === tree);
    items.push({
      classification: s ? 'present' : 'missing',
      role: 'tree',
      tree,
      path: onDisk?.path ?? null,
      space_id: s ? id : null,
      space_name: s?.name ?? null,
      owned: true,
      folder: s?.folder ?? null,
      resolved_worktree: null,
      reason: s ? 'projection_closed' : 'space_not_found',
    });
    if (s) actions.push({ op: 'space.close', role: 'tree', tree, space_id: id, destructive: true, reason: 'projection_closed' });
  }
  if (ledger.root_space_id) {
    const s = before.get(ledger.root_space_id);
    items.push({
      classification: s ? 'present' : 'missing',
      role: 'root',
      tree: null,
      path: grove.root,
      space_id: s ? ledger.root_space_id : null,
      space_name: s?.name ?? null,
      owned: true,
      folder: s?.folder ?? null,
      resolved_worktree: null,
      reason: s ? 'projection_closed' : 'space_not_found',
    });
    if (s) actions.push({ op: 'space.close', role: 'root', tree: null, space_id: ledger.root_space_id, destructive: true, reason: 'projection_closed' });
  }

  const plan: Plan = { items, actions, summary: summarise(items) };
  const report = baseReport(grove, ledger, version, home, plan, warnings);
  if (opts.dryRun) return report;

  const applied: Action[] = [];
  for (const a of actions) {
    // Ownership stays in the ledger until verification below proves the space gone.
    await opts.client.closeSpace(a.space_id!);
    applied.push(a);
  }

  // An accepted close is not proof. Re-read before clearing or forgetting ownership, and
  // check every space the ledger named, not only those that became actions.
  const after = new Map((await opts.client.listSpaces()).map((s) => [s.id, s]));
  for (const id of ledgerIds(ledger)) {
    if (!after.has(id)) continue;
    const planned = before.has(id);
    throw new GroveHerdrError(
      'E_HERDR_TARGET',
      planned ? `space ${id} is still present after close` : `ledgered space ${id} was not visible before close and is present after it`,
      { space_id: id, planned },
      'retry grove-herdr close; the ledger still names every space that may be live',
    );
  }

  if (opts.forget) {
    forgetProjection(grove.root);
    report.ledger.present = false;
  } else {
    new LedgerWriter(grove.root, ledger).clearProjection();
  }
  // The report describes the world after the close: what it closed is `closed` now.
  const closedIds = new Set(applied.map((a) => a.space_id));
  for (const item of report.plan.items) if (item.space_id && closedIds.has(item.space_id)) item.classification = 'closed';
  report.plan.summary = summarise(report.plan.items);
  report.applied = applied;
  return report;
}

/**
 * The command a launch runs: `grove agent run <grove> --tree <tree> [--agent <a>] [-- args]`.
 * Herdr runs a tab's argv in the person's interactive shell, which stays open after the
 * agent exits, so the scrollback survives without any trailing `exec`.
 */
export function agentArgv(grove: string, tree: string, agent: string | null, argv: string[] = []): string[] {
  const bin = process.env.GROVE_BIN ?? 'grove';
  return [bin, 'agent', 'run', grove, '--tree', tree, ...(agent ? ['--agent', agent] : []), ...(argv.length ? ['--', ...argv] : [])];
}

/**
 * Hand a task to an agent in a Tree's ledgered space: a new tab there, without moving the
 * person (`focus: false`). The space id is the ledger's, never one found by its folder.
 */
export async function launchAgent(o: {
  client: HerdrClient;
  spaceId: string;
  grove: Grove;
  tree: Tree;
  agent: string | null;
  argv: string[];
  wait?: boolean;
}): Promise<Launch> {
  const argv = agentArgv(o.grove.name, o.tree.name, o.agent, o.argv);
  const made = await o.client.newTab({ space: o.spaceId, name: o.agent ?? 'agent', folder: o.tree.path, argv });
  const launch: Launch = { tree: o.tree.name, space_id: made.space, tab_id: made.tab, terminal: made.terminal, argv };
  if (o.wait && made.terminal) launch.waited = await o.client.wait(made.terminal);
  return launch;
}
