# grove-herdr design

Status: implemented in 0.1.0 (2026-11-30); the sections below describe what was built. Design written 2026-11-30. Targets the **new Herdr**: the desktop app `herdr-app` (Herdr.app 0.1.18) on herdr-core (`hc` 0.1.22). It does not target the older `herdr` 0.9.x terminal multiplexer, which has a different API (`herdr workspace …`, `herdr-plugin.toml`) and none of the mod system below.

Sources read: the app's guide `defaults/AGENTS.md` (also written to `~/.config/herdr-app/AGENTS.md` on every start), `docs/mods.md`, `docs/labels.md`, the shipped `spaces`, `agents` and `worktree` mods in the herdr-app source (`~/projects/_repos_ext/_store/IDEs_Terminals/herdr-app`, `33306dd`), `herdr-app --skill`, `hc --skill`, and `herdr-app commands`.

## Target layout

`grove new checkout-retry --repo frontend --repo backend` should appear as:

```text
Spaces
  website                           ← ordinary spaces, exactly as stock Herdr
  ──────── GROVES ────────
  ▾ checkout-retry      2 repos     ← Grove root space (lead agent), folder groves/checkout-retry
      ⑂ frontend        ↑2  ●       ← Tree space, folder groves/checkout-retry/trees/checkout-retry@frontend
      ⑂ backend             ●       ← Tree space, folder groves/checkout-retry/trees/checkout-retry@backend
─────────────────────────────────
Agents
  Idle 1                            ← agents outside any Grove, exactly as stock Herdr
    website · Fix login redirect
  ──────── GROVES ────────
  ▾ checkout-retry      3           ← one fold per Grove
      Lead across repos         ○   ← the root's agents
    ▾ ⑂ frontend        1           ← one fold per Tree
        Port retry logic to v2  ◌
    ▸ ⑂ backend     1 blocked       ← folded: its most urgent state
```

Collapsed, the Grove row shows its Tree count and the most urgent agent state (blocked > done > working > idle, the app's own rule), and its Agents group shows a one-line summary. Mockups: https://claude.ai/artifact/HUGrSo9EuFpGxV3ukzC1WL (private; the "Focused Grove view" artboard is the current one).

## Why the new Herdr can do this

- **The sidebars are mods.** The Spaces list is the shipped `spaces` mod and the Agents list is the shipped `agents` mod, both JavaScript (gpui-kit) referenced by name from `layouts/main.json`. Worktree nesting is not a host rule: `spaces/main.js` `ordered()` asks Git for each space's toplevel and common dir and moves linked worktrees under their main checkout's space with `space.move`. A mod can apply any rule, including "Trees under their Grove".
- **Spaces are the app's structure, created by command.** `herdr-app do space.new --name … --folder … [--argv …] [--task …] --focus false`, `space.close`, `space.rename`, `space.move`, `tab.new`. A space's folder is where its first terminal is now (`panes()[i].cwd`), so nesting follows the live folder.
- **Terminals are core terminals.** `hc run --keep --label herdr.space=<id> --label herdr.tab=<id> -- <agent>` puts a program into a given space and tab; `hc send`, `hc wait`, `hc read` drive it.
- **Mod API** (`herdr.d.ts`): `spaces()`, `panes()`, `agents()`, `terminals()`, `run(command, args)`, `exec(cmd, args, {cwd})`, `readTextFile`, `watchFolder`, `setShared`/`shared`, `setAgentOrder`, `openOverlay`, palette entries in `mod.json`.

## Architecture

Three parts, all in this repository:

### 1. `grove-spaces` mod (the Spaces sidebar)

A copy of the shipped `spaces` mod (`mod.clone`, per the guide: shipped mods are Herdr's and are rewritten on start) with one change to `ordered()`: after repo nesting, nest each **Tree space** under its **Grove root space**.

- **Membership from the folder shape**, the same rule grove-cmux uses: a space whose folder is `<groves>/<g>/trees/<g>@<repo>` is a Tree of Grove `<g>`; a space whose folder is `<groves>/<g>` is that Grove's root. Confirm by finding the workspace's `.grove/config.json` above it and reading its `layout` templates (`readTextFile`), so a customised layout still works. No extra state, no labels, nothing written.
- **No root space open:** draw a non-selectable Grove header row (as the mod already draws machine headers) so the Trees still group.
- **Grove row:** Grove name, "N repos", fold chevron, most urgent status when folded. Tree rows: repo name (`<repo>` from `<g>@<repo>`), branch, ahead/behind, status dot, as the shipped rows do.
- Repo-worktree nesting for non-Grove spaces keeps working unchanged.

### 2. `grove-agents` mod (the Agents sidebar)

A copy of the shipped `agents` mod whose "Grouped by space" view merges a Grove's spaces into one group named after the Grove, each row prefixed with its Tree's repo (`backend · …`), the root's agents labelled with the Grove name. Calls `setAgentOrder` with the displayed order so `agent.next` / `agent.select` follow it.

Both mods share one Grove-membership module, `mods/grove-spaces/grove.js`. Herdr refuses a mod import that resolves outside the mod's own folder (`herdr-app check` reports "resolves outside the application directory"), so `grove-agents` carries a byte-identical copy: `npm run sync:mods` copies it and a test fails when the two differ. The module is pure (no `herdr` import): the mods hand it `readTextFile`, and Node tests load it directly. A shared value (`setShared`) was the alternative; it would have made the Agents list depend on the Spaces mod running and written membership into `shared.json`.

As built:

- Both mods are cloned from herdr-app **0.1.18** (the shipped copies match the source at `33306dd`); each `mod.json` records `cloned_from: {name, version}`, and every Grove change in `main.js` is marked `Grove:`. Re-cloning means copying the new shipped `main.js` and re-applying those marked hunks. `grove-agents` also renames its self-opening sort popup from `agents` to `grove-agents`, as `mod.clone` would.
- Membership is decided by the nearest `.grove/config.json` above a space's live folder (the first terminal's `cwd`, else the space folder), using its `layout.groves`, `layout.trees` and `conventions.tree`, as Grove itself knows a Grove: by its folder. `grove new` writes no record (checked with Grove 0.1.1 and 0.3.0; `grove show` reports `metadata: null`), so requiring one would hide real Groves. When Grove has written its record of the Grove, `<workspace>/.grove/groves/<grove>.json` (`kind: "grove"`, its own `name`), its `treeOrder` orders the Trees and a `state` other than `active` hides the Grove. The CLI warns when a record says the Grove is not active. A subfolder of a Tree is still that Tree; a folder in the Grove root but outside its Trees is the root. A folder whose name breaks the naming convention is not a member (Grove calls it loose content). Configs are cached and read again after a minute.
- In `grove-spaces`, Grove members are left out of repo-worktree nesting (a Tree is a linked worktree of the repo's main checkout, and the Grove wins), then `nestGroves` lists the spaces outside any Grove first and the Groves after them under a GROVES section row (one per machine), each Grove in the order of its first space. The owner asked for Groves to be kept separate in the UI (2026-12-01), which changes the mockup's interleaved order; the Agents list already separates them. Ordering moves only real spaces; header rows are not spaces. In the narrow rail, header rows are dropped and the Tree spaces still show.
- In `grove-agents`, agents outside any Grove list exactly as shipped. Below them, under a `GROVES` separator, each Grove is a fold: its root's agents first, then one fold per Tree (in Grove's Tree order) with that Tree's agents, ordered as Herdr lists them rather than by urgency; each row's icon carries the state. This is the owner's focused view (2026-12-01, mockup artboard "Focused Grove view"); it replaced an earlier MAIN / WORKTREES sectioning modelled on the person's `lanes` mod. `setAgentOrder` gets the displayed order.
- `grove-spaces` follows the mockup's rows: the Grove leaf avatar (`mods/grove-spaces/leaf.svg`), "N repos" open and the count plus a state dot folded, and a state dot on each Tree row (the shipped rows show agent state only in the rail).

### 3. `grove-herdr` CLI (create, run, close)

Grove stays the source of truth; this does no Git work and never removes a checkout.

- `grove-herdr open [<grove-root>] [--no-root]`: one space for the Grove root and one per Tree, via `herdr-app do space.new {name, folder, focus: false}`, Grove root first. Records each space id in the ownership ledger `<grove-root>/.grove-herdr/projection.json` after every creation (ported from grove-cmux). Nothing is adopted by path. Arguments go to `herdr-app do` as one JSON object, so a name cannot be read as a flag and `focus` stays a boolean.
- `grove-herdr sync [--allow-destructive] [--dry-run]`: same observe → classify → execute pass as grove-cmux; additive by default.
- `grove-herdr status [--json]`: ledger vs `herdr-app ls`.
- `grove-herdr run --tree <tree> [--agent <name>] [--wait] [-- <args>]`: one task to one agent in one Tree space, through `tab.new {space, name, folder, argv, focus: false}` running `grove agent run <grove> --tree <tree> …`. Herdr runs a tab's argv in the person's interactive shell, which stays open after the agent exits, so grove-cmux's trailing `exec $SHELL` is not needed. `--wait` blocks on `hc wait <terminal>`. `hc run --label herdr.space=…` was not used for the launch: started from an agent's terminal, an `hc run` terminal is that agent's child and ends with it unless `--outlive-parent`, and `tab.new` names the tab and returns its ids in one call. `hc send` is not used.
- `grove-herdr close [--dry-run] [--forget]`: `space.close {id, confirmed: true}` for exactly the ledgered spaces, Trees before the root, verify absence, preserve foreign spaces.
- Differences from grove-cmux: Herdr has no groups and one window per home, so there is no `detached` classification, no window resolution, and no group repair; `new` is not ported. The ledger records the Herdr home (`app_home`), and a ledger from another home refuses mutation. Trees are read off disk following the workspace config's layout, with Grove's defaults when there is none.

The mods do not depend on the CLI: a Grove opened by hand (spaces at the Tree folders) nests the same way.

## Installation

The mods install into `~/.config/herdr-app/mods/grove-spaces` and `…/grove-agents`, plus a layout `layouts/grove.json` cloned from `main` at the file level (the `layout.clone` command would also switch the window to it) whose `spaces` and `agents` blocks name the Grove mods. `grove-herdr install` copies them, records each file's hash in `<home>/.grove-herdr/install.json`, refuses before writing anything if a target exists that it did not write or that was edited since, and prints the `layout.switch` command; it switches nothing. The mods' `"place": "none"` means Herdr docks them nowhere on first sight. `grove-herdr uninstall` removes only unedited files it installed and refuses while the Grove layout is shown. `herdr-app check <mod folder>` must pass for each mod; the escape hatch `ctrl-alt-shift-escape` restores the default layout.

## Safety rules

- Never remove a checkout; Grove's `archive` / `delete` own removal and its unpushed-work checks.
- Close only ledgered spaces, by id. Labels and names are not ownership.
- Mods are read-only toward Git and Grove: they read and render, and only call `space.move` for ordering (as the shipped mod does).
- Do not edit the shipped mods or `AGENTS.md` / `.d.ts` files; work on copies.
- Do not change the person's live window while developing without asking.

## Trade-offs

- **Cloning the shipped mods** means tracking upstream changes to `spaces` and `agents` (Herdr rewrites the shipped copies on start; personal copies do not update). Keep the Grove change small and isolated (one function plus one module) so re-cloning and re-applying is cheap; record the herdr-app version cloned from.
- **Folder-shape membership** follows the live folder of a space's first terminal: an agent that `cd`s elsewhere moves its space out of the Grove. Acceptable; the ledger still knows which spaces grove-herdr made.

## Decisions

The mockup answers what were listed here as open questions:

- Grove root space: always created; it is the Grove's lead workspace (the mockup's Grove row). `open --no-root` remains for a Grove without one, and the mod draws a header row then.
- Per-repo trunk spaces: not part of the Grove view; a trunk space is an ordinary space (nested under its repo's space by the shipped rule).
- "New Grove" palette entry: none; the mods only read and render.
