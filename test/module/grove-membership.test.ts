import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  configCandidates,
  groupAgents,
  GroveMembership,
  membership,
  mostUrgent,
  nestGroves,
  parseWorkspace,
  parseGroveRecord,
  repoFromTree,
  sectionAgents,
  agentSection,
  spacePlace,
} from '../../mods/grove-spaces/grove.js';

const W = '/w';
const CONFIG = JSON.stringify({
  kind: 'workspace',
  layout: { repositories: 'repos/{repo}', groves: 'groves/{grove}', trees: 'groves/{grove}/trees/{tree}' },
  conventions: { branch: '{branchPrefix}{grove}', tree: '{grove}@{repo}' },
});
const ws = parseWorkspace(CONFIG, W)!;
const record = (name: string, state = 'active', trees: string[] = []) =>
  JSON.stringify({ kind: 'grove', name, state, treeOrder: trees.map((tree) => ({ repositoryId: 'r', tree })) });

test('both mods carry the same grove.js', () => {
  const a = readFileSync(new URL('../../mods/grove-spaces/grove.js', import.meta.url), 'utf8');
  const b = readFileSync(new URL('../../mods/grove-agents/grove.js', import.meta.url), 'utf8');
  assert.equal(b, a, 'run npm run sync:mods');
});

test('a folder at <groves>/<g>/trees/<g>@<repo> is a Tree of <g>', () => {
  const m = membership('/w/groves/thing/trees/thing@frontend', ws);
  assert.equal(m?.kind, 'tree');
  assert.equal(m?.grove, 'thing');
  assert.equal(m?.repo, 'frontend');
  assert.equal(m?.groveRoot, '/w/groves/thing');
});

test('a subfolder of a Tree is still that Tree', () => {
  const m = membership('/w/groves/thing/trees/thing@frontend/src/lib/', ws);
  assert.equal(m?.kind, 'tree');
  assert.equal(m?.repo, 'frontend');
});

test('the Grove folder itself is the Grove root', () => {
  const m = membership('/w/groves/thing', ws);
  assert.equal(m?.kind, 'root');
  assert.equal(m?.grove, 'thing');
  assert.equal(m?.key, membership('/w/groves/thing/trees/thing@api', ws)?.key);
});

test('a folder whose name breaks the Tree convention is not a Tree', () => {
  assert.equal(membership('/w/groves/thing/trees/scratch', ws), null);
  assert.equal(membership('/w/groves/thing/trees/other@api', ws), null);
});

test('folders outside the workspace, or in its repos, are not Grove members', () => {
  assert.equal(membership('/elsewhere/groves/thing', ws), null);
  assert.equal(membership('/w/repos/frontend', ws), null);
  assert.equal(membership('/w', ws), null);
});

test('a customised layout and naming convention are followed', () => {
  const custom = parseWorkspace(
    JSON.stringify({
      kind: 'workspace',
      layout: { groves: 'work/{grove}', trees: 'work/{grove}/{repo}/{tree}' },
      conventions: { tree: '{repo}-{grove}' },
    }),
    '/x',
  )!;
  const m = membership('/x/work/g1/api/api-g1', custom);
  assert.equal(m?.kind, 'tree');
  assert.equal(m?.repo, 'api');
  assert.equal(membership('/x/work/g1', custom)?.kind, 'root');
  assert.equal(membership('/x/work/g1/web/scratch', custom), null, 'a {repo} path still needs a conventional Tree name');
  // The default shape means nothing under a workspace that does not use it.
  assert.equal(membership('/x/groves/g1/trees/g1@api', custom), null);
});

test('repoFromTree follows the naming template', () => {
  assert.equal(repoFromTree('thing@frontend', 'thing'), 'frontend');
  assert.equal(repoFromTree('frontend--thing', 'thing', '{repo}--{grove}'), 'frontend');
  assert.equal(repoFromTree('a.b@c', 'a.b'), 'c');
  assert.equal(repoFromTree('axb@c', 'a.b'), null, 'the grove name is literal, not a pattern');
});

test('parseWorkspace refuses what is not a Grove workspace config', () => {
  assert.equal(parseWorkspace('not json', W), null);
  assert.equal(parseWorkspace(JSON.stringify({ kind: 'grove' }), W), null);
  assert.equal(
    parseWorkspace(JSON.stringify({ layout: { groves: 'g/{grove}', trees: 'trees/{tree}' } }), W),
    null,
    'Trees must be nested under their Grove',
  );
  assert.ok(parseWorkspace(JSON.stringify({ kind: 'workspace' }), W), 'missing layout uses the default');
});

test('configCandidates walks from the folder to /', () => {
  assert.deepEqual(configCandidates('/a/b'), ['/a/b/.grove/config.json', '/a/.grove/config.json', '/.grove/config.json']);
  assert.deepEqual(configCandidates('relative'), []);
});

test('GroveMembership answers undefined until loaded, then from the nearest config', async () => {
  const reads: string[] = [];
  const files: Record<string, string> = { '/w/.grove/config.json': CONFIG, '/w/.grove/groves/thing.json': record('thing') };
  const gm = new GroveMembership(async (path: string) => {
    reads.push(path);
    return files[path] ?? null;
  });
  const folder = '/w/groves/thing/trees/thing@api';
  assert.equal(gm.lookup(null, folder), undefined);
  assert.equal(gm.needs(null, folder), true);
  assert.equal(await gm.load(null, folder), true);
  assert.equal(gm.lookup(null, folder)?.repo, 'api');
  assert.equal(gm.needs(null, folder), false);
  const n = reads.length;
  assert.equal(await gm.load(null, folder), false);
  assert.equal(reads.length, n, 'a fresh cache reads nothing');
  assert.equal(gm.lookup(null, '/w/repos/api'), undefined, 'its own candidates are not read yet');
  await gm.load(null, '/w/repos/api');
  assert.equal(gm.lookup(null, '/w/repos/api'), null);
});

test('GroveMembership keeps machines apart and re-reads after maxAge', async () => {
  let clock = 0;
  let text: string | null = null;
  const gm = new GroveMembership(async (p: string, on: string | null) => (on !== 'vps' ? null : p === '/w/.grove/config.json' ? text : p === '/w/.grove/groves/g.json' ? record('g') : null), {
    maxAge: 100,
    now: () => clock,
  });
  const folder = '/w/groves/g/trees/g@api';
  await gm.load('vps', folder);
  await gm.load(null, folder);
  assert.equal(gm.lookup('vps', folder), null);
  text = CONFIG;
  assert.equal(await gm.load('vps', folder), false, 'not yet stale');
  clock = 101;
  assert.equal(await gm.load('vps', folder), true);
  assert.equal(gm.lookup('vps', folder)?.kind, 'tree');
  assert.equal(gm.lookup(null, folder), null);
});

test('a reader that throws counts as no Grove, not a crash', async () => {
  const gm = new GroveMembership(async () => {
    throw new Error('machine away');
  });
  await gm.load('vps', '/w/groves/g');
  assert.equal(gm.lookup('vps', '/w/groves/g'), null);
});

// Rows as the Spaces sidebar builds them before its Grove step.
const space = (id: string, status: string | null = null, machine: string | null = null) => ({
  w: { id, status, machine },
});
const memberOf = (map: Record<string, string>) => (r: { w: { id: string } }) => {
  const f = map[r.w.id];
  return f ? membership(f, ws) : null;
};

test('nestGroves puts Trees under their Grove root, after the other spaces, under a GROVES section', () => {
  const rows = [space('a'), space('fe', 'working'), space('b'), space('root'), space('be', 'blocked')];
  const out = nestGroves(rows, memberOf({
    fe: '/w/groves/thing/trees/thing@frontend',
    root: '/w/groves/thing',
    be: '/w/groves/thing/trees/thing@backend',
  }));
  assert.deepEqual(out.map((r: any) => r.w?.id ?? r.section), ['a', 'b', 'groves', 'root', 'fe', 'be']);
  const lead = out[3] as any;
  assert.equal(lead.grove.name, 'thing');
  assert.equal(lead.grove.repos, 2);
  assert.equal(lead.grove.status, 'blocked', 'most urgent: blocked > working');
  assert.equal(lead.tree, null);
  assert.deepEqual(out.slice(4, 6).map((r: any) => r.tree), ['├─', '└─']);
  assert.equal((out[5] as any).member.repo, 'backend');
});

test('nestGroves draws a header when no Grove root space is open', () => {
  const out = nestGroves(
    [space('fe'), space('x'), space('be')],
    memberOf({ fe: '/w/groves/g/trees/g@frontend', be: '/w/groves/g/trees/g@backend' }),
  );
  assert.deepEqual(out.map((r: any) => r.w?.id ?? r.section ?? 'header'), ['x', 'groves', 'header', 'fe', 'be']);
  assert.equal((out[2] as any).w, null);
  assert.equal((out[2] as any).grove.name, 'g');
});

test('nestGroves keeps two Groves and non-members apart', () => {
  const out = nestGroves(
    [space('g1t'), space('g2r'), space('plain'), space('g1r'), space('g2t')],
    memberOf({
      g1t: '/w/groves/one/trees/one@api',
      g1r: '/w/groves/one',
      g2r: '/w/groves/two',
      g2t: '/w/groves/two/trees/two@api',
    }),
  );
  assert.deepEqual(out.map((r: any) => r.w?.id ?? r.section), ['plain', 'groves', 'g1r', 'g1t', 'g2r', 'g2t']);
});

test('mostUrgent follows blocked > done > working > idle', () => {
  assert.equal(mostUrgent(['idle', 'working', 'done']), 'done');
  assert.equal(mostUrgent([null, 'idle']), 'idle');
  assert.equal(mostUrgent([null]), null);
});

test('spacePlace prefers the first terminal’s live folder', () => {
  const s = { folder: '/made', tabs: [{ id: 't1' }] };
  assert.equal(spacePlace(s, [{ tab: 't1', cwd: '/now' }]), '/now');
  assert.equal(spacePlace(s, [{ tab: 'other', cwd: '/x' }]), '/made');
});

test('groupAgents merges a Grove’s spaces into one group and prefixes rows', () => {
  const agent = (address: string, space: string, space_name = space) => ({ address, space, space_name });
  const list = [agent('t1', 'fe'), agent('t2', 'plain'), agent('t3', 'root', 'thing'), agent('t4', 'be')];
  const folders: Record<string, string> = {
    fe: '/w/groves/thing/trees/thing@frontend',
    root: '/w/groves/thing',
    be: '/w/groves/thing/trees/thing@backend',
  };
  const { list: out, info } = groupAgents(list, (id: string) => (folders[id] ? membership(folders[id]!, ws) : null));
  assert.deepEqual(out.map((a: any) => a.address), ['t1', 't3', 't4', 't2']);
  assert.equal(info.get('t1').label, 'thing');
  assert.equal(info.get('t1').id, info.get('t4').id);
  assert.equal(info.get('t1').prefix, 'frontend');
  assert.equal(info.get('t3').prefix, 'thing', 'the root’s agents are labelled with the Grove');
  assert.equal(info.get('t2').prefix, null);
  assert.equal(info.get('t2').label, 'plain');
});

test('the agents list sections MAIN, WORKTREES, then each Grove, keeping urgency order inside', () => {
  const thing = membership('/w/groves/thing/trees/thing@backend', ws);
  const root = membership('/w/groves/thing', ws);
  const by: Record<string, any> = {
    t1: agentSection(null, true), // a worktree, most urgent overall
    t2: agentSection(thing, false),
    t3: agentSection(null, false),
    t4: agentSection(root, false),
  };
  const list = ['t1', 't2', 't3', 't4'].map((address) => ({ address }));
  const { list: out, sections } = sectionAgents(list, (a: any) => by[a.address]);
  assert.deepEqual(sections.map((s: any) => s.kind), ['main', 'worktrees', 'grove']);
  assert.deepEqual(out.map((a: any) => a.address), ['t3', 't1', 't2', 't4']);
  assert.equal(sections[2].label, 'thing');
  assert.equal(sections[2].prefix, undefined, 'a section carries no prefix: each agent has its own');
  assert.equal(by.t2.prefix, 'backend');
  assert.equal(by.t4.prefix, 'thing');
  assert.equal(agentSection(thing, true).kind, 'grove', 'a Tree is a worktree too, but its Grove wins');
});

test('the folder shape makes a Grove; a record refines it with treeOrder and hides a non-active one', async () => {
  const files: Record<string, string> = {
    '/w/.grove/config.json': CONFIG,
    '/w/.grove/groves/live.json': record('live', 'active', ['live@b', 'live@a']),
    '/w/.grove/groves/old.json': record('old', 'archived'),
    '/w/.grove/groves/liar.json': record('someone-else'),
  };
  const gm = new GroveMembership(async (p: string) => files[p] ?? null);
  const at = async (f: string) => {
    await gm.load(null, f);
    return gm.lookup(null, f);
  };
  assert.equal((await at('/w/groves/live/trees/live@a'))?.order, 1, 'its place in treeOrder');
  const plain = await at('/w/groves/fresh/trees/fresh@a');
  assert.equal(plain?.kind, 'tree', 'grove new writes no record: the shape decides, as Grove does');
  assert.equal(plain?.order, null);
  assert.equal(await at('/w/groves/old/trees/old@a'), null, 'an archived Grove is not shown as one');
  assert.equal((await at('/w/groves/liar'))?.kind, 'root', 'a record naming another Grove is not this one’s: ignored');
});

test('nestGroves lists a Grove’s Trees in Grove’s treeOrder', () => {
  const m = (f: string, order: number | null) => ({ ...membership(f, ws)!, order });
  const map: Record<string, any> = {
    a: m('/w/groves/g/trees/g@alpha', 2),
    b: m('/w/groves/g/trees/g@beta', 0),
    c: m('/w/groves/g/trees/g@gamma', null),
    d: m('/w/groves/g/trees/g@delta', 1),
  };
  const out = nestGroves([space('a'), space('b'), space('c'), space('d')], (r: any) => map[r.w.id]);
  assert.deepEqual(out.filter((r: any) => r.w).map((r: any) => r.w.id), ['b', 'd', 'a', 'c']);
});

test('parseGroveRecord reads state and treeOrder, first mention wins', () => {
  const r = parseGroveRecord(JSON.stringify({ kind: 'grove', name: 'g', state: 'active', treeOrder: [{ tree: 'g@a' }, { tree: 'g@a' }, { tree: 'g@b' }] }), 'g');
  assert.deepEqual(r, { state: 'active', order: ['g@a', 'g@b'] });
  assert.equal(parseGroveRecord('{', 'g'), null);
  assert.equal(parseGroveRecord(JSON.stringify({ kind: 'workspace', name: 'g' }), 'g'), null);
});
