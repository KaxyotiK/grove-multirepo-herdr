// A fake herdr-app and hc for the offline suite. State lives in the JSON file named by
// FAKE_HERDR_STATE; every call is appended to its `log`. Usage: fake-herdr.mjs app|hc <args>.
//
// State: { version, window: bool, spaces: [{id,name,folder,machine,tabs}], next: n,
//          layout, failNew: n (fail the nth space.new), ignoreClose: [ids], log: [...] }

import { readFileSync, writeFileSync } from 'node:fs';

const statePath = process.env.FAKE_HERDR_STATE;
const state = JSON.parse(readFileSync(statePath, 'utf8'));
const [role, ...args] = process.argv.slice(2);
state.log ??= [];
state.log.push([role, ...args]);
const save = () => writeFileSync(statePath, JSON.stringify(state, null, 2));
const out = (v, code = 0) => {
  save();
  process.stdout.write(typeof v === 'string' ? v : `${JSON.stringify(v, null, 2)}\n`);
  process.exit(code);
};

const COMMANDS = [
  { name: 'space.new', args: ['name', 'folder', 'tab', 'argv', 'task', 'machine', 'focus'] },
  { name: 'space.close', args: ['id', 'confirmed'] },
  { name: 'space.move', args: ['id', 'index'] },
  { name: 'tab.new', args: ['name', 'space', 'folder', 'argv', 'task', 'focus', 'mod', 'props'] },
];

if (role === 'hc') {
  if (args[0] === 'wait') out({ terminal: args[1], status: 'idle', reason: 'stopped' });
  out({ error: `fake hc: ${args.join(' ')}` }, 2);
}

if (args[0] === '--version') out(`herdr-app ${state.version ?? '0.1.18'}\n`);
if (args[0] === 'commands') {
  const drop = new Set(state.dropCommands ?? []);
  out(COMMANDS.filter((c) => !drop.has(c.name)).map((c) => ({ name: c.name, args: c.args.map((name) => ({ name, required: false })), about: '' })));
}
if (state.window === false) {
  process.stderr.write('herdr-app: no window is open\n');
  save();
  process.exit(1);
}
if (args[0] === 'ls') out({ spaces: state.spaces, recent: [] });
if (args[0] === 'status') out({ layout: state.layout ?? 'main', errors: [] });
if (args[0] === 'do') {
  const command = args[1];
  const a = JSON.parse(args[2] ?? '{}');
  if (a.focus !== false && command !== 'space.close') out({ error: 'test: grove-herdr must pass focus false' }, 1);
  if (command === 'space.new') {
    state.newCount = (state.newCount ?? 0) + 1;
    if (state.failNew === state.newCount) out({ error: 'folder not found' }, 1);
    const n = (state.next = (state.next ?? 0) + 1);
    const space = { id: `sp${n}`, name: a.name ?? '', folder: a.folder ?? '', machine: null, active: false, tabs: [{ id: `tb${n}`, name: '1', active: true, settled: false, terminals: [{ terminal: `t${n}`, pane: `p${n}`, status: null, app: null, name: null, sub_agents: [] }] }] };
    state.spaces.push(space);
    out({ space: space.id, tab: `tb${n}`, terminal: `t${n}` });
  }
  if (command === 'space.close') {
    if (a.confirmed !== true) out({ error: 'test: close must be confirmed' }, 1);
    if (!state.spaces.some((s) => s.id === a.id)) out({ error: `no space ${a.id}` }, 1);
    if (!(state.ignoreClose ?? []).includes(a.id)) state.spaces = state.spaces.filter((s) => s.id !== a.id);
    out({});
  }
  if (command === 'tab.new') {
    const s = state.spaces.find((x) => x.id === a.space);
    if (!s) out({ error: `no space ${a.space}` }, 1);
    const n = (state.next = (state.next ?? 0) + 1);
    s.tabs.push({ id: `tb${n}`, name: a.name ?? String(s.tabs.length + 1), active: false, settled: false, terminals: [{ terminal: `t${n}`, pane: `p${n}`, status: null, app: null, name: null, sub_agents: [] }] });
    out({ space: s.id, tab: `tb${n}`, terminal: `t${n}` });
  }
  out({ error: `unknown command ${command}` }, 1);
}
out({ error: `fake herdr-app: ${args.join(' ')}` }, 2);
