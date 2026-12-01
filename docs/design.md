# grove-herdr design

Status: design, 2026-11-30. Targets the **new Herdr**: the desktop app `herdr-app` (Herdr.app 0.1.18) on herdr-core (`hc` 0.1.22). It does not target the older `herdr` 0.9.x terminal multiplexer, which has a different API (`herdr workspace …`, `herdr-plugin.toml`) and none of the mod system below.

Sources read: the app's guide `defaults/AGENTS.md` (also written to `~/.config/herdr-app/AGENTS.md` on every start), `docs/mods.md`, `docs/labels.md`, the shipped `spaces`, `agents` and `worktree` mods in the herdr-app source (`~/projects/_repos_ext/_store/IDEs_Terminals/herdr-app`, `33306dd`), `herdr-app --skill`, `hc --skill`, and `herdr-app commands`.

## Target layout

`grove new thing --repo frontend --repo backend` should appear as:

```text
Spaces
  thing                 2 repos     ← Grove root space (lead agent), folder groves/thing
    ├ frontend          ↑2  ●       ← Tree space, folder groves/thing/trees/thing@frontend
    └ backend               ●       ← Tree space, folder groves/thing/trees/thing@backend

Agents
  ▾ MAIN …
  ▾ THING 3                       ← one group per Grove
      Blocked  backend  · Approve migration?
      Working  frontend · Port retry logic to v2
      Idle     thing    · Lead across repos
```

Collapsed, the Grove row shows its Tree count and the most urgent agent state (blocked > done > working > idle, the app's own rule), and its Agents group shows a one-line summary. Mockup: https://claude.ai/artifact/HUGrSo9EuFpGxV3ukzC1WL (private).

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

Both mods share one Grove-membership module (`mods/grove-spaces/grove.js` imported by both, or a published `setShared("grove.membership", …)` from the spaces mod).

### 3. `grove-herdr` CLI (create, run, close)

Grove stays the source of truth; this does no Git work and never removes a checkout.

- `grove-herdr open [<grove-root>]`: one space for the Grove root and one per Tree, via `herdr-app do space.new --name … --folder … --focus false`, Grove root first. Records each space id in the ownership ledger `<grove-root>/.grove-herdr/projection.json` after every creation (ported from grove-cmux). Nothing is adopted by path.
- `grove-herdr sync [--allow-destructive] [--dry-run]`: same observe → classify → execute pass as grove-cmux; additive by default.
- `grove-herdr status [--json]`: ledger vs `herdr-app ls`.
- `grove-herdr run --tree <tree> [--agent <name>] [-- <args>]`: one task to one agent in one Tree space, through `tab.new --argv … --task …` or `hc run --keep --label herdr.space=… --label herdr.tab=…`.
- `grove-herdr close [--dry-run]`: `space.close` for exactly the ledgered spaces, Trees before the root, verify absence, preserve foreign spaces.

The mods do not depend on the CLI: a Grove opened by hand (spaces at the Tree folders) nests the same way.

## Installation

The mods install into `~/.config/herdr-app/mods/grove-spaces` and `…/grove-agents`, plus a cloned layout (`layout.clone` of `main`, e.g. `grove`) whose `spaces` and `agents` blocks name the Grove mods. `grove-herdr install` copies them and prints the `layout.switch` command; `grove-herdr uninstall` removes only what it installed. `herdr-app check <mod folder>` must pass for each mod; the escape hatch `ctrl-alt-shift-escape` restores the default layout.

## Safety rules

- Never remove a checkout; Grove's `archive` / `delete` own removal and its unpushed-work checks.
- Close only ledgered spaces, by id. Labels and names are not ownership.
- Mods are read-only toward Git and Grove: they read and render, and only call `space.move` for ordering (as the shipped mod does).
- Do not edit the shipped mods or `AGENTS.md` / `.d.ts` files; work on copies.
- Do not change the person's live window while developing without asking.

## Trade-offs

- **Cloning the shipped mods** means tracking upstream changes to `spaces` and `agents` (Herdr rewrites the shipped copies on start; personal copies do not update). Keep the Grove change small and isolated (one function plus one module) so re-cloning and re-applying is cheap; record the herdr-app version cloned from.
- **Folder-shape membership** follows the live folder of a space's first terminal: an agent that `cd`s elsewhere moves its space out of the Grove. Acceptable; the ledger still knows which spaces grove-herdr made.

## Open questions

- Grove root space: always create one (lead agent's home), or only the header row unless asked?
- Per-repo trunk spaces (`trunks/main@frontend`): show them, and where?
- A "New Grove" palette entry in the mod that runs `grove new` and `grove-herdr open`?
