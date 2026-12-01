#!/usr/bin/env node
/**
 * grove-herdr: project a Grove and its Trees into the Herdr app.
 *
 * Grove is the source of truth. This does no Git work and never removes a checkout. It
 * makes and closes Herdr spaces through `herdr-app do … --focus false`, reads them with
 * `herdr-app ls`, and owns exactly the spaces its ledger names.
 */

import { readFileSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { destructiveActions } from './classify.ts';
import { GroveHerdrError, isGroveHerdrError } from './errors.ts';
import { apply, closeProjection, launchAgent, observe, type Observation } from './engine.ts';
import { GroveRunner, readGroveFromDisk, type Grove } from './grove.ts';
import { appHome, HerdrClient } from './herdr.ts';
import { install, renderInstall, uninstall } from './install.ts';
import { readLedger } from './ledger.ts';
import { renderHuman, renderJson, type Launch } from './render.ts';

export function version(): string {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
  return pkg.version;
}

const COMMANDS = ['open', 'sync', 'status', 'close', 'run', 'install', 'uninstall'] as const;

const USAGE = `grove-herdr — project a Grove and its Trees into the Herdr app

Usage:
  grove-herdr open      [<grove-root>] [--no-root] [--json]
  grove-herdr sync      [<grove-root>] [--allow-destructive] [--dry-run] [--no-root] [--json]
  grove-herdr status    [<grove-root>] [--all] [--json]
  grove-herdr close     [<grove-root>] [--dry-run] [--forget] [--json]
  grove-herdr run       [<grove-root>] --tree <tree> [--agent <name>] [--wait] [-- <agent args>...]
  grove-herdr install   [--from <layout>] [--layout <name>] [--dry-run] [--json]
  grove-herdr uninstall [--dry-run] [--json]
  grove-herdr --version | --help

Options:
  --tree <tree>          run: the Tree to hand the task to (repo or full Tree name)
  --agent <name>         run: the grove agent to start (default: the Tree's default)
  --wait                 run: wait for the agent with hc wait, and report its status
  --allow-destructive    sync: close spaces whose Tree is gone (never the Grove root's)
  --no-root              open/sync: do not create a space at the Grove root
  --forget               close: remove .grove-herdr after a verified close
  --from <layout>        install: the layout to clone (default: main), e.g. your own
  --layout <name>        install: the Grove layout's name (default: grove)
  --dry-run              sync/close/install/uninstall: print the plan, change nothing
  --all                  status: also list spaces unrelated to this Grove
  --json                 machine output

Environment:
  HERDR_APP_HOME         Herdr's home (default: ~/.config/herdr-app)
  GROVE_HERDR_APP_BIN    the herdr-app command (default: herdr-app)
  GROVE_HERDR_HC_BIN     the hc command (default: hc)
  GROVE_BIN              the grove command run's agent tab starts (default: grove)
`;

const COMMAND_HELP: Record<string, string> = {
  open: `grove-herdr open [<grove-root>] [--no-root] [--json]

One space at the Grove root, then one per Tree, each made with focus false so the window
stays where it is. Every space id goes into <grove-root>/.grove-herdr/projection.json the
moment it is made. Additive and idempotent: a second run makes nothing. A space someone
opened at a Tree by hand is reported foreign and left alone.`,
  sync: `grove-herdr sync [<grove-root>] [--allow-destructive] [--dry-run] [--no-root] [--json]

Reconcile the projection with the Trees on disk. Additive by default: a Tree whose folder
is gone is reported stale and its space stays open; --allow-destructive closes it. The Grove
root's space is never closed by sync.`,
  status: `grove-herdr status [<grove-root>] [--all] [--json]

Read-only. Classifies the Grove root and every Tree as present, missing, stale or foreign,
and prints the actions sync would take. Exit 0 whenever a report was produced.`,
  close: `grove-herdr close [<grove-root>] [--dry-run] [--forget] [--json]

Close exactly the spaces the ledger names, Trees before the Grove root, then verify they
are gone before clearing the ledger. Closing a space ends the terminals in it. Checkouts are
never touched. --forget removes .grove-herdr after a verified close.`,
  run: `grove-herdr run [<grove-root>] --tree <tree> [--agent <name>] [--wait] [-- <agent args>...]

Hand one task to one agent in one Tree: opens the Grove first if needed, then a new tab in
that Tree's space runs "grove agent run <grove> --tree <tree> [--agent <name>] -- <args>",
without moving the window. Everything after "--" reaches the agent verbatim. --wait blocks
until the agent stops working (hc wait) and reports what hc said.`,
  install: `grove-herdr install [--from <layout>] [--layout <name>] [--dry-run] [--json]

Copy the grove-spaces and grove-agents mods into Herdr's mods/ folder and write a layout
(default "grove") cloned from --from (default main) whose Spaces and Agents blocks name
them; the Agents block is the one with id "agents", whatever mod it shows. Never
overwrites a file it did not write. Does not switch layout; it prints the command that does.`,
  uninstall: `grove-herdr uninstall [--dry-run] [--json]

Remove exactly the files install wrote, leaving any you edited. Refuses while the Grove
layout is the one shown.`,
};

interface Args {
  command: string;
  positional: string[];
  tree: string | null;
  agent: string | null;
  layout: string | null;
  from: string | null;
  allowDestructive: boolean;
  forget: boolean;
  noRoot: boolean;
  wait: boolean;
  dryRun: boolean;
  all: boolean;
  json: boolean;
  help: boolean;
  version: boolean;
  passthrough: string[];
  separator: boolean;
}

/** Which commands accept which flags. Anything else is a usage error, never silently ignored. */
const ALLOWED: Record<string, string[]> = {
  open: ['--no-root', '--json'],
  sync: ['--allow-destructive', '--dry-run', '--no-root', '--json'],
  status: ['--all', '--json'],
  close: ['--dry-run', '--forget', '--json'],
  run: ['--tree', '--agent', '--wait', '--no-root', '--json'],
  install: ['--from', '--layout', '--dry-run', '--json'],
  uninstall: ['--dry-run', '--json'],
};

export function parseArgs(argv: string[]): Args {
  const a: Args = {
    command: '',
    positional: [],
    tree: null,
    agent: null,
    layout: null,
    from: null,
    allowDestructive: false,
    forget: false,
    noRoot: false,
    wait: false,
    dryRun: false,
    all: false,
    json: false,
    help: false,
    version: false,
    passthrough: [],
    separator: false,
  };
  const seen: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i]!;
    if (a.separator) {
      a.passthrough.push(t);
      continue;
    }
    const flag = t.includes('=') && t.startsWith('--') ? t.slice(0, t.indexOf('=')) : t;
    const inline = t.includes('=') && t.startsWith('--') ? t.slice(t.indexOf('=') + 1) : undefined;
    switch (flag) {
      case '--':
        a.separator = true;
        continue;
      case '-h':
      case '--help':
        a.help = true;
        continue;
      case '-V':
      case '--version':
        a.version = true;
        continue;
      case '--json':
      case '--all':
      case '--allow-destructive':
      case '--forget':
      case '--no-root':
      case '--wait':
      case '--dry-run':
        seen.push(flag);
        if (flag === '--json') a.json = true;
        else if (flag === '--all') a.all = true;
        else if (flag === '--allow-destructive') a.allowDestructive = true;
        else if (flag === '--forget') a.forget = true;
        else if (flag === '--no-root') a.noRoot = true;
        else if (flag === '--wait') a.wait = true;
        else a.dryRun = true;
        continue;
      case '--tree':
      case '--agent':
      case '--layout':
      case '--from': {
        const v = inline ?? argv[++i];
        if (v === undefined || v === '') throw new GroveHerdrError('E_USAGE', `${flag} needs a value`, { flag });
        seen.push(flag);
        if (flag === '--tree') a.tree = v;
        else if (flag === '--agent') a.agent = v;
        else if (flag === '--from') a.from = v;
        else a.layout = v;
        continue;
      }
      default:
        break;
    }
    if (t.startsWith('-')) throw new GroveHerdrError('E_USAGE', `unknown option ${t}`, { option: t });
    if (a.command === '') a.command = t;
    else a.positional.push(t);
  }
  if (a.help || a.version || a.command === '') return a;
  const allowed = ALLOWED[a.command];
  if (allowed) {
    const bad = seen.find((f) => !allowed.includes(f));
    if (bad) {
      throw new GroveHerdrError(
        'E_USAGE',
        `${a.command} does not accept ${bad}`,
        { command: a.command, flag: bad },
        bad === '--allow-destructive' ? 'run grove-herdr sync --allow-destructive to close spaces whose Tree is gone' : `run grove-herdr ${a.command} --help`,
      );
    }
    if (a.separator && a.command !== 'run') {
      throw new GroveHerdrError('E_USAGE', `${a.command} takes nothing after "--"`, { command: a.command, after_separator: a.passthrough }, 'pass agent arguments to grove-herdr run --tree <tree> -- <args>');
    }
    const maxPositional = a.command === 'install' || a.command === 'uninstall' ? 0 : 1;
    if (a.positional.length > maxPositional) {
      throw new GroveHerdrError('E_USAGE', `${a.command} accepts ${maxPositional ? 'at most one Grove root' : 'no positional argument'}`, { command: a.command, positional: a.positional });
    }
  }
  return a;
}

export async function main(argv: string[]): Promise<number> {
  let args: Args;
  try {
    args = parseArgs(argv);
  } catch (e) {
    return fail(e, argv.includes('--json'));
  }
  if (args.version) {
    process.stdout.write(`${version()}\n`);
    return 0;
  }
  if (args.command === '' || args.help) {
    const help = COMMAND_HELP[args.command];
    process.stdout.write(help ? `${help}\n` : USAGE);
    return args.command === '' && !args.help ? 2 : 0;
  }
  if (!(COMMANDS as readonly string[]).includes(args.command)) {
    return fail(new GroveHerdrError('E_USAGE', `unknown command "${args.command}"`, { command: args.command }), args.json);
  }
  try {
    switch (args.command) {
      case 'status':
        return await cmdStatus(args);
      case 'open':
      case 'sync':
        return await cmdProject(args);
      case 'close':
        return await cmdClose(args);
      case 'run':
        return await cmdRun(args);
      case 'install':
        process.stdout.write(renderInstall(install({ home: appHome(), layout: args.layout ?? undefined, from: args.from ?? undefined, dryRun: args.dryRun, version: version() }), args.json));
        return 0;
      case 'uninstall':
        process.stdout.write(renderInstall(await uninstall({ home: appHome(), dryRun: args.dryRun, client: new HerdrClient() }), args.json));
        return 0;
      default:
        return 2;
    }
  } catch (e) {
    return fail(e, args.json);
  }
}

/** A Grove opened with --no-root: Trees recorded, no root space. */
function rootless(groveRoot: string): boolean {
  const l = readLedger(groveRoot);
  return l !== null && l.root_space_id === null && Object.keys(l.trees).length > 0;
}

function groveRootFrom(args: Args): string {
  return resolve(args.positional[0] ?? process.cwd());
}

async function cmdStatus(args: Args): Promise<number> {
  const client = new HerdrClient();
  const obs = await observe({ groveRoot: groveRootFrom(args), client, mutating: false, root: !rootless(groveRootFrom(args)) });
  // status reads only. Asserted here, not just in a test, so an edit that adds a mutation
  // to the read path fails loudly.
  const mutations = client.mutations();
  if (mutations.length > 0) {
    throw new GroveHerdrError('E_INTERNAL', 'status issued a mutating command', { calls: mutations.map((m) => m.args.slice(0, 2).join(' ')) });
  }
  process.stdout.write(args.json ? renderJson(obs.report) : renderHuman(obs.report, { all: args.all }));
  return 0;
}

type LaunchHook = (obs: Observation, client: HerdrClient) => Promise<Launch[]>;

async function cmdProject(args: Args, launch?: LaunchHook): Promise<number> {
  const client = new HerdrClient();
  const groveRoot = groveRootFrom(args);
  // Only an explicit open adds the Grove root's space. sync and run keep the projection's
  // shape: a Grove opened with --no-root (Trees recorded, no root) stays without one.
  const root = !args.noRoot && (args.command === 'open' && !launch ? true : !rootless(groveRoot));
  const obs = await observe({ groveRoot, client, mutating: true, root });
  if (args.dryRun) {
    process.stdout.write(args.json ? renderJson(obs.report) : renderHuman(obs.report, { all: args.all }));
    return 0;
  }
  const applied = await apply(obs, { client, allowDestructive: args.command === 'sync' && args.allowDestructive });
  const launched = launch ? await launch(obs, client) : undefined;
  // Re-observe so the report describes the world after the run.
  const after = await observe({ groveRoot, client, mutating: false, root });
  after.report.applied = applied;
  if (launched) after.report.launched = launched;
  const wouldClose = destructiveActions(after.plan.actions);
  if (wouldClose.length > 0) {
    after.report.warnings.push(
      `${wouldClose.length} stale space${wouldClose.length === 1 ? '' : 's'} left open; sync --allow-destructive would close ${wouldClose.length === 1 ? 'it' : 'them'}`,
    );
  }
  process.stdout.write(args.json ? renderJson(after.report) : renderHuman(after.report, { all: args.all }));
  return 0;
}

async function cmdClose(args: Args): Promise<number> {
  const report = await closeProjection({ groveRoot: groveRootFrom(args), client: new HerdrClient(), forget: args.forget, dryRun: args.dryRun });
  process.stdout.write(args.json ? renderJson(report) : renderHuman(report));
  return 0;
}

async function cmdRun(args: Args): Promise<number> {
  if (!args.tree) {
    throw new GroveHerdrError('E_USAGE', 'run needs --tree <tree>', { command: 'run' }, 'pass --tree <tree>; grove-herdr status lists the Trees of this Grove');
  }
  const requested = args.tree;
  // Before Herdr is touched: a mistyped Tree or agent must not open N+1 spaces on its way
  // to "no". grove is asked from the Tree's folder, so Tree and Grove defaults count.
  const target = resolveTree(readGroveFromDisk(groveRootFrom(args)), requested);
  await assertAgentDefined(target.path, args.agent);
  return cmdProject({ ...args, command: 'open' }, async (obs, client) => {
    const tree = resolveTree(obs.grove, requested);
    // Re-read: the space may have been made by this run's open.
    const spaceId = readLedger(obs.grove.root)?.trees[tree.name];
    if (!spaceId) {
      throw new GroveHerdrError('E_PRECONDITION', `tree ${tree.name} has no space to run in`, { tree: tree.name }, 'run grove-herdr open first, and check that the Tree folder still exists');
    }
    return [await launchAgent({ client, spaceId, grove: obs.grove, tree, agent: args.agent, argv: args.passthrough, wait: args.wait })];
  });
}

/** Accept the repo ("api") or the full Tree name ("grove@api"). */
function resolveTree(grove: Grove, requested: string) {
  const obs = { grove };
  const hits = obs.grove.trees.filter((t) => t.name === requested || t.shortName === requested);
  if (hits.length === 1) return hits[0]!;
  if (hits.length > 1) {
    throw new GroveHerdrError('E_AMBIGUOUS_TARGET', `"${requested}" names ${hits.length} Trees of grove ${obs.grove.name}`, { requested, matches: hits.map((t) => t.name) }, `pass the full name, one of: ${hits.map((t) => t.name).join(', ')}`);
  }
  throw new GroveHerdrError(
    'E_USAGE',
    `grove ${obs.grove.name} has no Tree "${requested}"`,
    { requested, trees: obs.grove.trees.map((t) => t.name) },
    obs.grove.trees.length > 0 ? `use one of: ${obs.grove.trees.map((t) => t.shortName).join(', ')}` : 'this Grove has no Trees',
  );
}

/**
 * Refuse a named agent grove does not define, before anything is created. grove reports an
 * undefined agent inside the terminal, where it looks exactly like a launch. A grove that
 * cannot answer is not a refusal: failing to check is not evidence the agent is missing.
 */
async function assertAgentDefined(cwd: string, agent: string | null): Promise<void> {
  const listed = await new GroveRunner().listAgents(cwd);
  if (listed === null) return;
  const agents = listed.agents;
  if (!agent) {
    // grove refuses inside the terminal when nothing resolves; say so here instead.
    if (listed.default === null) {
      throw new GroveHerdrError(
        'E_PRECONDITION',
        'no agent named and grove has no default agent for this Tree',
        { defined: agents.map((a) => a.name) },
        agents.length > 0 ? `pass --agent <one of: ${agents.map((a) => a.name).join(', ')}>, or configure a default in grove` : 'run grove agent add <name> <command> and pass --agent <name>',
      );
    }
    return;
  }
  const hit = agents.find((a) => a.name === agent);
  if (!hit) {
    throw new GroveHerdrError(
      'E_PRECONDITION',
      `grove defines no agent named "${agent}"`,
      { agent, defined: agents.map((a) => a.name) },
      agents.length > 0 ? `use one of: ${agents.map((a) => a.name).join(', ')}, or grove agent add ${agent} <command>` : `run grove agent add ${agent} <command> first`,
    );
  }
  if (!hit.available) {
    throw new GroveHerdrError('E_PRECONDITION', `grove agent "${agent}" is defined but its command is not executable`, { agent }, `check the command with grove agent ls, then fix it or re-add ${agent}`);
  }
}

function fail(e: unknown, json: boolean): number {
  const err = isGroveHerdrError(e)
    ? e
    : new GroveHerdrError('E_INTERNAL', (e as Error)?.message ?? String(e), { stack: (e as Error)?.stack?.split('\n').slice(0, 5).join('\n') ?? null });
  process.stderr.write(json ? `${JSON.stringify(err.toJSON(), null, 2)}\n` : `${err.toHuman()}\n`);
  return err.code;
}

function invokedDirectly(): boolean {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (invokedDirectly()) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (e: unknown) => {
      process.exitCode = fail(e, false);
    },
  );
}
