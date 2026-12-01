// Grove membership, shared by the grove-spaces and grove-agents mods.
//
// A space belongs to a Grove by the shape of its live folder, confirmed by the Grove
// workspace's own `.grove/config.json` above it: a folder matching `layout.trees`
// (default groves/{grove}/trees/{tree}) is a Tree of that Grove, and one matching
// `layout.groves` (default groves/{grove}) is the Grove's root. No labels, no extra
// state, nothing written.
//
// Pure: it imports nothing from "herdr", so Node tests load it, and the mods hand it a
// file reader. Herdr loads a mod's modules only from that mod's folder, so grove-agents
// carries a byte-identical copy of this file; mods/grove-spaces/grove.js is canonical
// (`npm run sync:mods` copies it, and a test fails when the copies differ).

export const DEFAULT_LAYOUT = Object.freeze({ groves: "groves/{grove}", trees: "groves/{grove}/trees/{tree}" });
export const DEFAULT_TREE_NAME = "{grove}@{repo}";
// The app's own rule: a space's status is its most urgent agent's.
export const RANK = Object.freeze({ blocked: 4, done: 3, working: 2, idle: 1 });

const parts = (path) => String(path).split("/").filter(Boolean);
const token = (segment) => /^\{([A-Za-z][A-Za-z0-9]*)\}$/.exec(segment)?.[1] ?? null;

export function mostUrgent(statuses) {
  return statuses.reduce((top, s) => ((RANK[s] ?? 0) > (RANK[top] ?? 0) ? s : top), null);
}

// Where a space is now: its first terminal's live folder, else where it was made.
// `ps`: panes(), read once by the caller.
export function spacePlace(space, ps) {
  const tabs = new Set((space.tabs ?? []).map((t) => t.id));
  return ps.find((p) => tabs.has(p.tab) && p.cwd)?.cwd || space.folder;
}

// Every `.grove/config.json` that could hold the workspace a folder is in, nearest first.
export function configCandidates(folder) {
  if (typeof folder !== "string" || !folder.startsWith("/")) return [];
  const p = parts(folder);
  const out = [];
  for (let n = p.length; n >= 0; n--) out.push(`/${[...p.slice(0, n), ".grove", "config.json"].join("/")}`);
  return out;
}

// A workspace config's text as the templates membership needs, or null when it is not a
// Grove workspace config this module understands. `root`: the folder holding `.grove`.
export function parseWorkspace(text, root) {
  let raw;
  try { raw = JSON.parse(text); } catch { return null; }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  if (raw.kind !== undefined && raw.kind !== "workspace") return null;
  const layout = raw.layout && typeof raw.layout === "object" ? raw.layout : {};
  const groves = parts(typeof layout.groves === "string" ? layout.groves : DEFAULT_LAYOUT.groves);
  const trees = parts(typeof layout.trees === "string" ? layout.trees : DEFAULT_LAYOUT.trees);
  const treeName = typeof raw.conventions?.tree === "string" ? raw.conventions.tree : DEFAULT_TREE_NAME;
  if (!groves.map(token).includes("grove") || !trees.map(token).includes("tree")) return null;
  // Grove itself refuses a layout whose Trees are not nested under their Grove.
  if (trees.length <= groves.length || groves.some((s, i) => trees[i] !== s)) return null;
  return { root: `/${parts(root).join("/")}`, groves, trees, treeName };
}

// The workspace a config path describes: its folder is the one holding `.grove`.
export function workspaceRootOf(configPath) {
  return configPath.replace(/\/\.grove\/config\.json$/, "") || "/";
}

function match(rel, template) {
  if (rel.length < template.length) return null;
  const values = {};
  for (let i = 0; i < template.length; i++) {
    const t = token(template[i]);
    if (t) values[t] = rel[i];
    else if (template[i] !== rel[i]) return null;
  }
  return values;
}

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// The repo half of a Tree's name under the naming convention ("{grove}@{repo}"), or null
// when the name does not follow it (Grove reports such a folder as loose content).
export function repoFromTree(tree, grove, treeName = DEFAULT_TREE_NAME) {
  if (!treeName.includes("{repo}")) return tree;
  const pattern = treeName.split(/(\{grove\}|\{repo\})/).map((piece) =>
    piece === "{grove}" ? escape(grove) : piece === "{repo}" ? "(.+)" : escape(piece)).join("");
  return new RegExp(`^${pattern}$`).exec(tree)?.[1] ?? null;
}

// Which Grove a folder belongs to under one workspace, or null.
//   { kind: "tree", grove, tree, repo, groveRoot, key }  inside a Tree (its subfolders too)
//   { kind: "root", grove, groveRoot, key }              in the Grove root, outside its Trees
// `machine` keeps two machines' same-named Groves apart in `key`.
export function membership(folder, ws, machine = null) {
  if (!ws || typeof folder !== "string") return null;
  const p = parts(folder), root = parts(ws.root);
  if (p.length < root.length || root.some((s, i) => p[i] !== s)) return null;
  const rel = p.slice(root.length);
  const grovePath = (grove) => `/${[...root, ...ws.groves.map((s) => (token(s) === "grove" ? grove : s))].join("/")}`;
  const key = (grove) => JSON.stringify([machine ?? null, ws.root, grove]);
  const tree = match(rel, ws.trees);
  if (tree?.grove && tree.tree) {
    const named = repoFromTree(tree.tree, tree.grove, ws.treeName);
    // With {repo} in the path the name must still follow the convention (else: loose content).
    const repo = tree.repo !== undefined ? (named === tree.repo || !ws.treeName.includes("{repo}") ? tree.repo : null) : named;
    if (repo) return { kind: "tree", grove: tree.grove, tree: tree.tree, repo, groveRoot: grovePath(tree.grove), key: key(tree.grove) };
    return null;
  }
  const root_ = match(rel, ws.groves);
  if (root_?.grove) return { kind: "root", grove: root_.grove, groveRoot: grovePath(root_.grove), key: key(root_.grove) };
  return null;
}

// Grove's own record of a Grove: `<workspace>/.grove/groves/<grove>.json`.
export function groveRecordPath(ws, grove) {
  return `${ws.root === "/" ? "" : ws.root}/.grove/groves/${grove}.json`;
}

// The parts of a Grove record membership needs, or null when it is not that Grove's record.
// `order`: its Tree names in Grove's treeOrder, first mention wins.
export function parseGroveRecord(text, grove) {
  let raw;
  try { raw = JSON.parse(text); } catch { return null; }
  if (!raw || typeof raw !== "object" || raw.kind !== "grove" || raw.name !== grove) return null;
  const order = [];
  for (const t of Array.isArray(raw.treeOrder) ? raw.treeOrder : []) {
    if (typeof t?.tree === "string" && !order.includes(t.tree)) order.push(t.tree);
  }
  return { state: raw.state === "active" ? "active" : String(raw.state ?? "unknown"), order };
}

const isConfig = (path) => path.endsWith("/.grove/config.json");

// Reads and caches the Grove files membership depends on: the workspace config above a
// folder, then, for a folder in a Grove's shape, Grove's record of that Grove. Grove knows a
// Grove by its folder (`grove new` writes no record; `grove show` reports metadata null), so
// the shape decides. The record, which Grove writes once a Grove has settings, refines it:
// its treeOrder orders the Trees, and a state other than active hides the Grove. `read(path, machine)` resolves with the file's text or null when absent (the
// mods pass Herdr's readTextFile). Lookups are synchronous and answer from the cache; `load`
// fills it. A file is read again after `maxAge` ms, so a changed layout, a new Grove or an
// archived one is picked up without a restart.
export class GroveMembership {
  constructor(read, { maxAge = 60000, now = () => Date.now() } = {}) {
    this.read = read;
    this.maxAge = maxAge;
    this.now = now;
    this.files = new Map(); // JSON([machine, path]) -> { value: parsed | null, at } ; absent: never read
    this.loading = new Set();
  }

  entry(machine, path) {
    return this.files.get(JSON.stringify([machine ?? null, path]));
  }

  // The folder's membership by shape and the record it needs, without the record's verdict:
  // undefined while a config is unread, null outside every Grove.
  shape(machine, folder) {
    for (const path of configCandidates(folder)) {
      const e = this.entry(machine, path);
      if (!e) return undefined;
      // The nearest workspace decides: a Grove workspace inside another is its own.
      if (e.value) {
        const m = membership(folder, e.value, machine);
        return m ? { m, record: groveRecordPath(e.value, m.grove) } : null;
      }
    }
    return null;
  }

  // The member a folder is, null when it is in no Grove, undefined while its files load.
  lookup(machine, folder) {
    const found = this.shape(machine, folder);
    if (!found) return found;
    const r = this.entry(machine, found.record);
    if (!r) return undefined;
    if (!r.value) return { ...found.m, order: null };
    if (r.value.state !== "active") return null;
    const i = found.m.kind === "tree" ? r.value.order.indexOf(found.m.tree) : -1;
    return { ...found.m, order: i < 0 ? null : i };
  }

  due(machine, folder) {
    const now = this.now();
    const stale = (path) => {
      const k = JSON.stringify([machine ?? null, path]);
      const e = this.files.get(k);
      return !this.loading.has(k) && (!e || now - e.at > this.maxAge);
    };
    const paths = configCandidates(folder).filter(stale);
    const found = this.shape(machine, folder);
    if (found && stale(found.record)) paths.push(found.record);
    return paths;
  }

  // Whether `load` has anything to read for this folder (cheap; call it before spawning).
  needs(machine, folder) {
    return this.due(machine, folder).length > 0;
  }

  // Reads every file `folder` depends on that is missing or old: the configs, then the
  // record they lead to. Resolves with true when anything it knew changed.
  async load(machine, folder) {
    let changed = false;
    for (let round = 0; round < 2; round++) {
      const due = this.due(machine, folder);
      if (!due.length) break;
      await Promise.all(due.map(async (path) => {
        const k = JSON.stringify([machine ?? null, path]);
        this.loading.add(k);
        let value = null;
        try {
          const text = await this.read(path, machine ?? null);
          if (text != null) {
            value = isConfig(path)
              ? parseWorkspace(text, workspaceRootOf(path))
              : parseGroveRecord(text, path.split("/").pop().replace(/\.json$/, ""));
          }
        } catch {
          // Unreadable (a machine away): not a Grove for now, asked again after maxAge.
          value = null;
        }
        this.loading.delete(k);
        const before = this.files.get(k);
        if (!before || JSON.stringify(before.value) !== JSON.stringify(value)) changed = true;
        this.files.set(k, { value, at: this.now() });
      }));
    }
    return changed;
  }
}

// The Spaces sidebar's Grove step. `rows`: the sidebar's ordered rows ({ w, ... }), Grove
// members left un-nested by the repo step. `memberOf(row)`: its membership or null.
// Spaces outside any Grove keep their order and come first. The Groves follow, apart from
// them under a section row ({ section: "groves", machine }) per machine, each Grove in the
// order its first space had: the Grove root space as the Grove row (or a header row when no
// root space is open), then its other spaces as children (`tree` carries the tree lines).
// The section row is also where the rows stop being ordinary spaces in the list's order, so
// the sidebar moves Grove spaces after the others.
export function nestGroves(rows, memberOf) {
  const members = rows.map((r) => memberOf(r) ?? null);
  const byKey = new Map();
  rows.forEach((r, i) => {
    const m = members[i];
    if (!m) return;
    if (!byKey.has(m.key)) byKey.set(m.key, []);
    byKey.get(m.key).push({ r, m });
  });
  const out = rows.filter((_r, i) => !members[i]);
  const done = new Set();
  const sectioned = new Set();
  rows.forEach((r, i) => {
    const m = members[i];
    if (!m) return;
    if (done.has(m.key)) return;
    done.add(m.key);
    const all = byKey.get(m.key);
    const lead = all.find((x) => x.m.kind === "root") ?? null;
    // Trees in Grove's own order (treeOrder), anything it does not list after them.
    const kids = all.filter((x) => x !== lead)
      .map((x, n) => ({ x, n }))
      .sort((a, b) => (a.x.m.order ?? Infinity) - (b.x.m.order ?? Infinity) || a.n - b.n)
      .map(({ x }) => x);
    const repos = new Set(all.filter((x) => x.m.kind === "tree").map((x) => x.m.repo));
    const grove = {
      key: m.key,
      name: m.grove,
      root: m.groveRoot,
      repos: repos.size,
      status: mostUrgent(all.map((x) => x.r.w?.status ?? null)),
      machine: r.w?.machine ?? null,
    };
    if (!sectioned.has(grove.machine)) {
      sectioned.add(grove.machine);
      out.push({ section: "groves", w: null, machine: grove.machine });
    }
    out.push(lead ? { ...lead.r, tree: null, grove, member: lead.m } : { header: true, grove, w: null, machine: grove.machine });
    kids.forEach((x, n) => out.push({ ...x.r, tree: n === kids.length - 1 ? "└─" : "├─", groveKey: m.key, member: x.m }));
  });
  return out;
}

// The Agents list's Grove step, for the grouped view: agents of one Grove's spaces next to
// each other, at the place of the first, everything else in order. Returns the new list and
// each agent's group: { id, label, prefix } where prefix is the Tree's repo (or the Grove's
// name for the root's agents), null outside a Grove.
export function groupAgents(list, memberOfSpace) {
  const info = new Map();
  for (const a of list) {
    const m = memberOfSpace(a.space) ?? null;
    info.set(a.address, m
      ? { id: `grove-${m.key}`, label: m.grove, prefix: m.kind === "tree" ? m.repo : m.grove }
      : { id: `sp-${a.space}`, label: a.space_name || "", prefix: null });
  }
  const order = [];
  const buckets = new Map();
  for (const a of list) {
    const id = info.get(a.address).id;
    if (!buckets.has(id)) { buckets.set(id, []); order.push(id); }
    buckets.get(id).push(a);
  }
  return { list: order.flatMap((id) => buckets.get(id)), info };
}

// The Agents list's sections: MAIN, WORKTREES, then one per Grove (the Groves come last, apart
// from the rest, as in the Spaces list), each keeping the list's order inside it. `sectionOf(a)`:
// { id, label, kind: "main" | "grove" | "worktrees", prefix }. Returns the regrouped list
// (for setAgentOrder) and the sections, each with its agents.
export function sectionAgents(list, sectionOf) {
  const sections = new Map();
  for (const a of list) {
    const s = sectionOf(a);
    // A section is its id, label and kind; `prefix` belongs to each agent, not the section.
    if (!sections.has(s.id)) sections.set(s.id, { id: s.id, label: s.label, kind: s.kind, members: [] });
    sections.get(s.id).members.push(a);
  }
  const weight = { main: 0, worktrees: 1, grove: 2 };
  const ordered = [...sections.values()].sort((x, y) => weight[x.kind] - weight[y.kind]);
  return { list: ordered.flatMap((s) => s.members), sections: ordered };
}

// Where an agent's space goes in the priority view: its Grove's section when it is in one,
// WORKTREES when it is a linked worktree outside any Grove, else MAIN.
export function agentSection(member, linked) {
  if (member) return { id: `grove-${member.key}`, label: member.grove, kind: "grove", prefix: member.kind === "tree" ? member.repo : member.grove };
  if (linked) return { id: "worktrees", label: "Worktrees", kind: "worktrees", prefix: null };
  return { id: "main", label: "Main", kind: "main", prefix: null };
}
