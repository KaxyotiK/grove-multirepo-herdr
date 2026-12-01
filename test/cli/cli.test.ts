import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { handSpace, makeWorld } from '../helpers/world.ts';

const CLI = new URL('../../dist/cli.js', import.meta.url).pathname;
const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string };
const bare = (...args: string[]) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });

test('--version prints the package version', () => {
  const r = bare('--version');
  assert.equal(r.status, 0);
  assert.equal(r.stdout.trim(), pkg.version);
});

test('the built binary runs on its own, as npm link and npm install -g run it', () => {
  const r = spawnSync(CLI, ['--version'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.error?.message ?? r.stderr);
  assert.equal(r.stdout.trim(), pkg.version);
});

test('an unknown command or misplaced flag is a usage error', () => {
  assert.equal(bare('frobnicate').status, 2);
  assert.equal(bare('open', '--allow-destructive').status, 2, 'open never closes, so the flag is refused');
  assert.equal(bare('status', 'g', '--', 'x').status, 2, 'only run takes arguments after --');
  assert.equal(bare('install', 'extra').status, 2);
});

test('status on an unprojected Grove reports root and Trees missing and changes nothing', () => {
  const w = makeWorld();
  const r = w.run('status', w.groveRoot, '--json');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.json.summary.missing, 3);
  assert.deepEqual(r.json.actions.map((a: any) => [a.op, a.role, a.tree]), [
    ['space.create', 'root', null],
    ['space.create', 'tree', 'thing@backend'],
    ['space.create', 'tree', 'thing@frontend'],
  ]);
  assert.deepEqual(w.mutations(), []);
  assert.equal(w.ledger(), null);
});

test('open makes the Grove root space first, then one per Tree, without focus, and records each', () => {
  const w = makeWorld();
  const r = w.run('open', w.groveRoot, '--json');
  assert.equal(r.status, 0, r.stderr);
  const made = w.mutations().map((c) => [c[2], JSON.parse(c[3]!)]);
  assert.deepEqual(made.map(([cmd, a]) => [cmd, a.name, a.folder, a.focus]), [
    ['space.new', 'thing', w.groveRoot, false],
    ['space.new', 'backend', join(w.groveRoot, 'trees', 'thing@backend'), false],
    ['space.new', 'frontend', join(w.groveRoot, 'trees', 'thing@frontend'), false],
  ]);
  const l = w.ledger();
  assert.equal(l.root_space_id, 'sp1');
  assert.deepEqual(l.trees, { 'thing@backend': 'sp2', 'thing@frontend': 'sp3' });
  assert.equal(l.app_home, w.appHome);
  assert.equal(r.json.summary.present, 3);

  const again = w.run('open', w.groveRoot, '--json');
  assert.equal(again.status, 0);
  assert.equal(w.mutations().length, 3, 'a second open makes nothing');
  assert.deepEqual(again.json.applied, []);
});

test('open --no-root makes only the Tree spaces', () => {
  const w = makeWorld();
  assert.equal(w.run('open', w.groveRoot, '--no-root').status, 0);
  assert.equal(w.mutations().length, 2);
  assert.equal(w.ledger().root_space_id, null);
});

test('the ledger is written after every creation, so a failed run resumes without duplicates', () => {
  const w = makeWorld();
  w.setState({ failNew: 3 });
  const r = w.run('open', w.groveRoot, '--json');
  assert.equal(r.status, 6, 'E_HERDR_COMMAND');
  assert.equal(w.ledger().root_space_id, 'sp1');
  assert.deepEqual(w.ledger().trees, { 'thing@backend': 'sp2' });
  w.setState({ failNew: 0 });
  assert.equal(w.run('open', w.groveRoot).status, 0);
  assert.equal(w.state().spaces.length, 3);
  assert.deepEqual(Object.keys(w.ledger().trees).sort(), ['thing@backend', 'thing@frontend']);
});

test('a space opened at a Tree by hand is foreign: never adopted, never closed', () => {
  const w = makeWorld();
  handSpace(w, 'mine', join(w.groveRoot, 'trees', 'thing@frontend'), 'frontend');
  const s = w.run('status', w.groveRoot, '--json');
  const foreign = s.json.items.find((i: any) => i.classification === 'foreign');
  assert.equal(foreign.space_id, 'mine');
  assert.equal(foreign.tree, 'thing@frontend');
  w.run('open', w.groveRoot);
  assert.notEqual(w.ledger().trees['thing@frontend'], 'mine');
  assert.equal(w.run('close', w.groveRoot).status, 0);
  assert.deepEqual(w.state().spaces.map((x: any) => x.id), ['mine']);
});

test('sync leaves a removed Tree’s space open unless --allow-destructive, and never closes the root', () => {
  const w = makeWorld();
  w.run('open', w.groveRoot);
  rmSync(join(w.groveRoot, 'trees', 'thing@frontend'), { recursive: true });
  const dry = w.run('sync', w.groveRoot, '--dry-run', '--json');
  assert.equal(dry.json.summary.stale, 1);
  const plain = w.run('sync', w.groveRoot, '--json');
  assert.equal(plain.status, 0);
  assert.equal(w.state().spaces.length, 3);
  assert.match(plain.json.warnings.join('\n'), /stale space left open/);
  const destroy = w.run('sync', w.groveRoot, '--allow-destructive', '--json');
  assert.equal(destroy.status, 0, destroy.stderr);
  assert.deepEqual(w.state().spaces.map((x: any) => x.id), ['sp1', 'sp2']);
  assert.deepEqual(w.ledger().trees, { 'thing@backend': 'sp2' });
  assert.equal(w.ledger().root_space_id, 'sp1');
});

test('a ledgered space closed by hand is recreated by sync', () => {
  const w = makeWorld();
  w.run('open', w.groveRoot);
  w.setState({ spaces: w.state().spaces.filter((s: any) => s.id !== 'sp2') });
  const st = w.run('status', w.groveRoot, '--json');
  assert.equal(st.json.items.find((i: any) => i.tree === 'thing@backend').reason, 'space_not_found');
  w.run('sync', w.groveRoot);
  assert.equal(w.ledger().trees['thing@backend'], 'sp4');
});

test('close closes the ledgered Trees before the root, by id, verifies, then clears the ledger', () => {
  const w = makeWorld();
  w.run('open', w.groveRoot);
  handSpace(w, 'other', '/somewhere/else');
  const dry = w.run('close', w.groveRoot, '--dry-run', '--json');
  assert.equal(dry.json.actions.length, 3);
  assert.equal(w.state().spaces.length, 4);
  const r = w.run('close', w.groveRoot, '--json');
  assert.equal(r.status, 0, r.stderr);
  const closes = w.mutations().filter((c) => c[2] === 'space.close').map((c) => JSON.parse(c[3]!).id);
  assert.deepEqual(closes, ['sp2', 'sp3', 'sp1']);
  assert.deepEqual(w.state().spaces.map((x: any) => x.id), ['other']);
  assert.deepEqual(w.ledger().trees, {});
  assert.equal(w.ledger().root_space_id, null);
  assert.equal(r.json.summary.closed, 3, 'the report describes the world after the close');
  assert.equal(r.json.summary.present, 0);
  assert.ok(existsSync(join(w.groveRoot, 'trees', 'thing@frontend')), 'checkouts are never touched');
});

test('close keeps the ledger when a space survives, and --forget removes it after success', () => {
  const w = makeWorld();
  w.run('open', w.groveRoot);
  w.setState({ ignoreClose: ['sp3'] });
  const r = w.run('close', w.groveRoot, '--json');
  assert.equal(r.status, 5, 'E_HERDR_TARGET');
  assert.equal(w.ledger().trees['thing@frontend'], 'sp3');
  w.setState({ ignoreClose: [] });
  assert.equal(w.run('close', w.groveRoot, '--forget').status, 0);
  assert.equal(existsSync(join(w.groveRoot, '.grove-herdr')), false);
});

test('close with no ledger refuses', () => {
  const w = makeWorld();
  assert.equal(w.run('close', w.groveRoot).status, 12);
});

test('run opens the Grove and starts grove agent run in a new tab of the Tree’s space', () => {
  const w = makeWorld();
  const r = w.run('run', w.groveRoot, '--tree', 'frontend', '--agent', 'claude', '--wait', '--json', '--', 'port the retry logic');
  assert.equal(r.status, 0, r.stderr);
  const tab = w.mutations().find((c) => c[2] === 'tab.new')!;
  const a = JSON.parse(tab[3]!);
  assert.equal(a.space, w.ledger().trees['thing@frontend']);
  assert.equal(a.focus, false);
  assert.equal(a.folder, join(w.groveRoot, 'trees', 'thing@frontend'));
  assert.deepEqual(a.argv.slice(1), ['agent', 'run', 'thing', '--tree', 'thing@frontend', '--agent', 'claude', '--', 'port the retry logic']);
  assert.equal(r.json.launched[0].waited.status, 'idle');
  assert.ok(w.state().log.some((c: string[]) => c[0] === 'hc' && c[1] === 'wait'));
});

test('run refuses an agent grove does not define before touching Herdr', () => {
  const w = makeWorld();
  const r = w.run('run', w.groveRoot, '--tree', 'frontend', '--agent', 'nope');
  assert.equal(r.status, 12);
  assert.match(r.stderr, /use one of: claude/);
  assert.deepEqual(w.mutations(), []);
});

test('run names an unknown Tree and refuses', () => {
  const w = makeWorld();
  const r = w.run('run', w.groveRoot, '--tree', 'nope');
  assert.equal(r.status, 2);
  assert.match(r.stderr, /use one of: backend, frontend/);
});

test('no open window refuses before any mutation', () => {
  const w = makeWorld();
  w.setState({ window: false });
  const r = w.run('open', w.groveRoot, '--json');
  assert.equal(r.status, 3);
  assert.equal(r.json.class, 'E_HERDR_UNAVAILABLE');
  assert.deepEqual(w.mutations(), []);
});

test('an old herdr-app or one missing a command refuses', () => {
  const w = makeWorld();
  w.setState({ version: '0.1.17' });
  assert.equal(w.run('status', w.groveRoot).status, 7);
  w.setState({ version: '0.1.18', dropCommands: ['tab.new'] });
  const r = w.run('open', w.groveRoot);
  assert.equal(r.status, 7);
  assert.match(r.stderr, /tab\.new/);
});

test('a ledger written against another Herdr home refuses mutation', () => {
  const w = makeWorld();
  w.run('open', w.groveRoot);
  const r = spawnSync(process.execPath, [CLI, 'open', w.groveRoot], { encoding: 'utf8', env: { ...w.env, HERDR_APP_HOME: join(w.dir, 'other-home') } });
  assert.equal(r.status, 12);
  assert.match(r.stderr, /projected into the Herdr home/);
});

test('a folder that is not a Grove refuses', () => {
  const w = makeWorld();
  mkdirSync(join(w.dir, 'plain'));
  assert.equal(w.run('status', join(w.dir, 'plain')).status, 12);
});

test('a customised workspace layout decides where the Trees are', () => {
  const w = makeWorld({ repos: [], config: { kind: 'workspace', layout: { groves: 'work/{grove}', trees: 'work/{grove}/{repo}/{tree}' }, conventions: { tree: '{repo}-{grove}' } } });
  const root = join(w.workspace, 'work', 'g1');
  mkdirSync(join(root, 'api', 'api-g1'), { recursive: true });
  mkdirSync(join(root, 'web', 'scratch'), { recursive: true });
  const r = w.run('status', root, '--json');
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.json.items.filter((i: any) => i.role === 'tree').map((i: any) => i.tree), ['api-g1']);
  assert.match(r.json.warnings.join('\n'), /scratch/);
});

test('install copies both mods and a layout naming them, refuses to overwrite, and uninstall removes only its files', () => {
  const w = makeWorld();
  const r = w.run('install', '--json');
  assert.equal(r.status, 0, r.stderr);
  for (const f of ['main.js', 'mod.json', 'grove.js']) {
    assert.ok(existsSync(join(w.appHome, 'mods', 'grove-spaces', f)));
    assert.ok(existsSync(join(w.appHome, 'mods', 'grove-agents', f)));
  }
  const layout = readFileSync(join(w.appHome, 'layouts', 'grove.json'), 'utf8');
  assert.match(layout, /"mod": "grove-spaces"/);
  assert.match(layout, /"mod": "grove-agents"/);
  assert.match(layout, /"mod": "tabs"/);
  assert.deepEqual(w.mutations(), [], 'install does not switch layout');
  assert.equal(w.run('install').status, 0, 'reinstalling over its own files is fine');

  // Uninstall while the Grove layout is shown refuses.
  w.setState({ layout: 'grove' });
  assert.equal(w.run('uninstall').status, 12);
  w.setState({ layout: 'main' });

  // An edited file is kept.
  writeFileSync(join(w.appHome, 'mods', 'grove-agents', 'main.js'), '// mine\n');
  writeFileSync(join(w.appHome, 'mods', 'grove-agents', 'gpui-kit.d.ts'), '// herdr wrote this\n');
  const u = w.run('uninstall', '--json');
  assert.equal(u.status, 0, u.stderr);
  assert.deepEqual(u.json.kept, [join('mods', 'grove-agents', 'main.js')]);
  assert.equal(existsSync(join(w.appHome, 'mods', 'grove-spaces')), false);
  assert.equal(existsSync(join(w.appHome, 'layouts', 'grove.json')), false);
  assert.ok(existsSync(join(w.appHome, 'mods', 'grove-agents', 'main.js')));
  assert.ok(existsSync(join(w.appHome, 'layouts', 'main.json')));
});

test('install refuses a mod folder or layout it did not write, before writing anything', () => {
  const w = makeWorld();
  mkdirSync(join(w.appHome, 'mods', 'grove-agents'), { recursive: true });
  writeFileSync(join(w.appHome, 'mods', 'grove-agents', 'main.js'), '// someone else\n');
  const r = w.run('install', '--json');
  assert.equal(r.status, 12);
  assert.equal(existsSync(join(w.appHome, 'mods', 'grove-spaces')), false);
  assert.equal(existsSync(join(w.appHome, 'layouts', 'grove.json')), false);
});

test('install --from clones a personal layout and replaces whatever its agents block shows', () => {
  const w = makeWorld();
  writeFileSync(
    join(w.appHome, 'layouts', 'lanes.json'),
    JSON.stringify({ id: 'root', type: 'row', children: [{ id: 'spaces', type: 'block', content: { mod: 'spaces' } }, { id: 'agents', type: 'block', content: { mod: 'lanes' } }, { id: 'files', type: 'block', content: { mod: 'files' } }] }),
  );
  const r = w.run('install', '--from', 'lanes', '--json');
  assert.equal(r.status, 0, r.stderr);
  const layout = JSON.parse(readFileSync(join(w.appHome, 'layouts', 'grove.json'), 'utf8'));
  assert.deepEqual(layout.children.map((c: any) => c.content.mod), ['grove-spaces', 'grove-agents', 'files']);
  assert.equal(w.run('install', '--from', 'nope', '--layout', 'grove2').status, 12);
});

test('sync and run keep a Grove opened with --no-root without a root space; open adds it', () => {
  const w = makeWorld();
  w.run('open', w.groveRoot, '--no-root');
  assert.deepEqual(w.run('status', w.groveRoot, '--json').json.actions, [], 'status agrees with sync');
  assert.equal(w.run('sync', w.groveRoot).status, 0);
  assert.equal(w.run('run', w.groveRoot, '--tree', 'frontend').status, 0);
  assert.equal(w.ledger().root_space_id, null);
  assert.equal(w.mutations().filter((c) => c[2] === 'space.new').length, 2);
  assert.equal(w.run('open', w.groveRoot).status, 0);
  assert.ok(w.ledger().root_space_id, 'an explicit open adds the root');
});

test('run refuses an unknown Tree, or no agent with no default, before touching Herdr', () => {
  const w = makeWorld({ agents: { agents: [{ name: 'claude', available: true }], default: null } });
  assert.equal(w.run('run', w.groveRoot, '--tree', 'nope').status, 2);
  const r = w.run('run', w.groveRoot, '--tree', 'frontend');
  assert.equal(r.status, 12);
  assert.match(r.stderr, /no default agent/);
  assert.deepEqual(w.mutations(), [], 'nothing was opened on the way to no');
  assert.equal(w.run('run', w.groveRoot, '--tree', 'frontend', '--agent', 'claude').status, 0);
});

test('status warns only when Grove’s record says the Grove is not active', () => {
  const plain = makeWorld({ record: false });
  assert.doesNotMatch(plain.run('status', plain.groveRoot, '--json').json.warnings.join('\n'), /record/, 'grove new writes no record; that is normal');
  const w = makeWorld();
  writeFileSync(join(w.workspace, '.grove', 'groves', 'thing.json'), JSON.stringify({ kind: 'grove', name: 'thing', state: 'archived' }));
  assert.match(w.run('status', w.groveRoot, '--json').json.warnings.join('\n'), /says it is archived/);
});
