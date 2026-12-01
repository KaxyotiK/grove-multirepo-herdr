/**
 * The two renderers: pure functions of one Report. Neither computes a classification, an
 * action or a count of its own.
 */

import type { Action, Classification, Item, Plan } from './classify.ts';

export const STATUS_SCHEMA = 'grove-herdr.status/1';

export interface Report {
  grove: { name: string; root: string; layout_config: string | null };
  herdr: { app_version: string; minimum: string; app_home: string };
  ledger: { present: boolean; path: string; schema: number | null; herdr_app: string | null };
  plan: Plan;
  warnings: string[];
  /** Set by open/sync/close; absent on status and dry runs. */
  applied?: Action[];
  /** Set by run. */
  launched?: Launch[];
}

export interface Launch {
  tree: string;
  space_id: string;
  tab_id: string | null;
  terminal: string | null;
  argv: string[];
  /** Set by run --wait: what `hc wait` reported. */
  waited?: Record<string, unknown>;
}

const ORDER: Classification[] = ['present', 'missing', 'stale', 'closed', 'foreign', 'ignore'];

export function renderJson(r: Report): string {
  return `${JSON.stringify(
    {
      schema: STATUS_SCHEMA,
      grove: r.grove,
      herdr: r.herdr,
      ledger: r.ledger,
      items: r.plan.items,
      summary: r.plan.summary,
      actions: r.plan.actions,
      warnings: r.warnings,
      ...(r.applied ? { applied: r.applied } : {}),
      ...(r.launched ? { launched: r.launched } : {}),
    },
    null,
    2,
  )}\n`;
}

export function renderHuman(r: Report, opts: { all?: boolean } = {}): string {
  const lines: string[] = [];
  lines.push(`grove ${r.grove.name}   ${r.grove.root}`);
  lines.push(`herdr-app ${r.herdr.app_version}   home ${r.herdr.app_home}`);
  lines.push(`ledger ${r.ledger.present ? `${r.ledger.path} schema ${r.ledger.schema}` : 'absent'}`);
  lines.push('');
  const shown = r.plan.items
    .filter((i) => opts.all || i.classification !== 'ignore')
    .sort((a, b) => ORDER.indexOf(a.classification) - ORDER.indexOf(b.classification));
  if (shown.length === 0) {
    lines.push('  (nothing to report)');
  } else {
    const w1 = Math.max(...shown.map((i) => i.classification.length));
    const w2 = Math.max(...shown.map((i) => label(i).length));
    for (const i of shown) lines.push(`  ${i.classification.padEnd(w1)}  ${label(i).padEnd(w2)}  ${evidenceFor(i)}`);
  }
  lines.push('');
  lines.push(summaryLine(r.plan.summary, Boolean(opts.all)));
  const preview = actionPreview(r.plan.actions, r.applied);
  if (preview) lines.push(preview);
  for (const l of r.launched ?? []) {
    lines.push(`launched ${l.tree} in space ${l.space_id}${l.terminal ? ` (terminal ${l.terminal})` : ''}: ${l.argv.join(' ')}`);
    if (l.waited) lines.push(`  waited: ${JSON.stringify(l.waited)}`);
  }
  for (const w of r.warnings) lines.push(`warning: ${w}`);
  return `${lines.join('\n')}\n`;
}

function label(i: Item): string {
  if (i.role === 'root' && !i.tree) return '(grove root)';
  return i.tree ?? i.space_name ?? '—';
}

function evidenceFor(i: Item): string {
  const id = i.space_id ?? '—';
  switch (i.classification) {
    case 'present':
      return `${id}  ${i.path ?? ''}`;
    case 'missing':
      return i.reason === 'space_not_found' ? '—  the ledgered space no longer exists' : '—  never projected';
    case 'stale':
      return `${id}  tree no longer on disk`;
    case 'closed':
      return `${id}  closed`;
    case 'foreign':
      return `${id}  "${i.space_name ?? ''}" at ${i.folder ?? '?'}, not in ledger`;
    default:
      return `${id}  ${i.folder ?? ''}`;
  }
}

function summaryLine(summary: Record<Classification, number>, all: boolean): string {
  const parts: string[] = [];
  for (const c of ORDER) {
    if (c === 'ignore' && !all) continue;
    if (summary[c] > 0) parts.push(`${summary[c]} ${c}`);
  }
  return parts.length > 0 ? parts.join(', ') : 'nothing classified';
}

/** A fold over the same array sync executes. */
export function actionPreview(actions: Action[], applied?: Action[]): string | null {
  const plural = (n: number) => `${n} space${n === 1 ? '' : 's'}`;
  if (applied) {
    const creates = applied.filter((a) => a.op === 'space.create').length;
    const closes = applied.filter((a) => a.op === 'space.close').length;
    const bits: string[] = [];
    if (creates) bits.push(`created ${plural(creates)}`);
    if (closes) bits.push(`closed ${plural(closes)}`);
    return bits.length > 0 ? bits.join('; ') : 'nothing to do';
  }
  if (actions.some((a) => a.reason === 'projection_closed')) {
    const closes = actions.filter((a) => a.op === 'space.close').length;
    return closes ? `close would close ${plural(closes)}` : 'close would change nothing';
  }
  const creates = actions.filter((a) => a.op === 'space.create').length;
  const closes = actions.filter((a) => a.destructive).length;
  const bits: string[] = [];
  if (creates) bits.push(`sync would create ${plural(creates)}`);
  if (closes) bits.push(`--allow-destructive would close ${closes}`);
  return bits.length > 0 ? bits.join('; ') : null;
}
