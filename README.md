# grove-herdr

Project a [Grove](https://github.com/KaxyotiK/grove-multirepo) and its Trees into the [Herdr](https://herdr.dev) desktop app (herdr-app on herdr-core): the Grove as the parent space, one child space per Tree (one per repository), and the Grove's agents grouped together. It ships two Herdr mods (`grove-spaces`, `grove-agents`) and the `grove-herdr` CLI.

[Grove](https://github.com/KaxyotiK/grove-multirepo) (`grove-multirepo` on npm) is the workspace-local multi-repo worktree manager this builds on: a Grove is one unit of work across several repositories, with one worktree (a Tree) per repository.

This is the Herdr counterpart of [grove-multirepo-cmux](https://github.com/KaxyotiK/grove-multirepo-cmux). Grove is the source of truth; this wrapper does no Git work of its own and never removes a checkout. It lives outside the Grove CLI because Grove's constitution (§III, §VI) excludes sockets, remote control of agent sessions, and projection code from the CLI runtime. It targets the new Herdr app, not the older `herdr` 0.9.x terminal multiplexer.

<img src="docs/images/sidebar.png" alt="Herdr's sidebar with grove-herdr: an ordinary space and its agent first, then a GROVES section listing the Grove checkout-retry with its frontend and backend Trees, and in the Agents list a matching GROVES section with each agent named by its Tree's repo" width="300" align="right">

What grove-herdr adds to Herdr's sidebar, shown here with the demo (`scripts/demo.sh`):

- **Spaces:** ordinary spaces (`website`) keep their place. Below them, a **GROVES** section lists each Grove: the root space with the Grove leaf and its repo count, and under it one row per Tree, named by its repo, with its branch's ahead/behind and its agents' state (`frontend` ↑2 and working, `backend` blocked).
- **Agents:** MAIN and WORKTREES as before, then the same **GROVES** section, one group per Grove, split by state, each agent named by its Tree's repo (`backend · Approve migration?`) or, in the root, by the Grove (`checkout-retry · Lead across repos`).

<br clear="right">


## The mods

- **`grove-spaces`** is a copy of Herdr's shipped `spaces` sidebar (cloned from herdr-app 0.1.18) that nests each Tree space under its Grove root space, and lists the Groves apart from the other spaces under a GROVES section, as the Agents list does. A space belongs to a Grove by its live folder: `<groves>/<g>/trees/<g>@<repo>` (or a subfolder) is a Tree of `<g>`, `<groves>/<g>` is its root, read against the Grove workspace's `.grove/config.json` above it (so a customised `layout` or naming convention is followed) as Grove itself knows a Grove: by its folder. When Grove has also written its record of the Grove (`.grove/groves/<g>.json`, once the Grove has settings), its `treeOrder` orders the Trees and a state other than `active` hides the Grove. The Grove row carries the Grove leaf, "N repos" and a fold chevron; folded, it shows the Tree count and a dot for the most urgent state among its spaces (blocked > done > working > idle). Tree rows show the repo, branch icon, ahead/behind and their own state dot. With no root space open, a non-selectable Grove header heads the Trees. Repo-worktree nesting for every other space works as shipped.
- **`grove-agents`** is a copy of the shipped `agents` list. Like the `lanes` variant, both views are sectioned MAIN and WORKTREES (an agent whose pane folder is a linked worktree), and the Groves follow under the same GROVES divider as the Spaces list, one section per Grove with the Grove leaf. In the priority view each section is split into Blocked / Done / Working / Idle, and a folded section says how many are in its most urgent state ("1 blocked"); in the grouped view MAIN and WORKTREES hold space groups and a Grove's section holds all its spaces' agents. Rows in a Grove's section are named by their Tree's repo (the root's agents by the Grove's name). Both views publish their order with `setAgentOrder`, so `agent.next` and `agent.select` follow what is drawn.

Both read and render only; the one command they run is `space.move`, for ordering, as the shipped `spaces` mod does. They share one module, `mods/grove-spaces/grove.js`; Herdr loads a mod's modules only from its own folder, so `grove-agents` carries an identical copy (`npm run sync:mods`; a test fails if they differ). The mods do not need the CLI: a Grove whose spaces were opened by hand nests the same way.

## The CLI

```text
grove-herdr open      [<grove-root>] [--no-root] [--json]
grove-herdr sync      [<grove-root>] [--allow-destructive] [--dry-run] [--no-root] [--json]
grove-herdr status    [<grove-root>] [--all] [--json]
grove-herdr close     [<grove-root>] [--dry-run] [--forget] [--json]
grove-herdr run       [<grove-root>] --tree <tree> [--agent <name>] [--wait] [-- <agent args>...]
grove-herdr install   [--from <layout>] [--layout <name>] [--dry-run] [--json]
grove-herdr uninstall [--dry-run] [--json]
```

- `open` makes one space at the Grove root (unless `--no-root`; `sync` and `run` keep a Grove opened that way without one), then one per Tree, with `herdr-app do space.new … focus:false`, so the window stays where it is. Each space id goes into the ledger `<grove-root>/.grove-herdr/projection.json` the moment it is made, so a failed run resumes without duplicates. A second `open` makes nothing.
- `status` and `sync --dry-run` classify the Grove root and every Tree as `present`, `missing`, `stale` or `foreign` against `herdr-app ls`, and print the actions `sync` would take; `status` asserts it issued no mutating command.
- `sync` is the same pass, additive by default. A Tree whose folder is gone is `stale` and its space stays open; `--allow-destructive` closes it. The Grove root's space is never closed by `sync`.
- `close` closes exactly the ledgered spaces by id, Trees before the root, verifies with `herdr-app ls` that they are gone (the report lists them as `closed`), then clears the ledger (`--forget` removes `.grove-herdr`). Closing a space ends its terminals. Checkouts are never touched.
- `run` opens the Grove if needed, then starts `grove agent run <grove> --tree <tree> [--agent <name>] -- <args>` in a new tab of that Tree's ledgered space (`tab.new … focus:false`). Everything after `--` reaches the agent verbatim. `--wait` blocks on `hc wait` and reports what it said. A named agent grove does not define is refused before Herdr is touched.
- `install` copies both mods into `~/.config/herdr-app/mods/` (or `$HERDR_APP_HOME`) and writes a layout (default `grove`) cloned from `--from` (default `main`; e.g. `--from lanes` for a personal layout) whose Spaces and Agents blocks name the Grove mods. The Agents block is the one with id `agents`, whatever mod it shows. It never overwrites a file it did not write and does not switch layout: it prints `herdr-app do layout.switch --name grove`. `ctrl-alt-shift-escape` always restores the default layout. `uninstall` removes only the files install wrote that are still unedited, and refuses while the Grove layout is shown.

### Ownership

The ledger is the sole answer to "did grove-herdr create this space". Names, folders and labels are not ownership: an unnamed space follows its terminal's folder, anyone can rename one, any terminal can carry any label. A space someone opened at a Tree by hand is reported `foreign` and never adopted or closed. Space ids belong to one Herdr home, so a ledger written against another `HERDR_APP_HOME` refuses mutation rather than recording new ids over the old ones.

### Exit codes

| Code | Class | Meaning |
|---|---|---|
| 0 | | a report was produced |
| 1 | `E_INTERNAL` | a bug in grove-herdr |
| 2 | `E_USAGE` | bad flag, argument or command |
| 3 | `E_HERDR_UNAVAILABLE` | herdr-app missing or no window open |
| 5 | `E_HERDR_TARGET` | a ledgered space survived close |
| 6 | `E_HERDR_COMMAND` | a herdr-app or hc command failed |
| 7 | `E_HERDR_INCOMPATIBLE` | herdr-app below 0.1.18 or missing a command |
| 8 | `E_GROVE_FAILED` | grove failed |
| 10 | `E_LEDGER` | the ledger is unreadable or newer |
| 11 | `E_AMBIGUOUS_TARGET` | a Tree name matches more than one Tree |
| 12 | `E_PRECONDITION` | not a Grove, no ledger, other Herdr home, install conflict |

See [docs/design.md](docs/design.md) for the design and its open questions.

## Install

```bash
npm install -g grove-multirepo grove-multirepo-herdr   # Grove, and grove-herdr with its mods
grove-herdr install                                     # add --from <layout> to clone your own layout
herdr-app do layout.switch --name grove                 # show the Grove sidebar
```

`grove-herdr install` is the only step that writes into Herdr's home; installing the package does not. Grove is a separate package, needed only for `run`; an existing `grove` (a linked checkout, say) works as well.

## Agent skill

`skills/grove-herdr/SKILL.md` teaches an agent (Claude, Codex, pi) to drive a projection: the model, the commands, handing a task to a Tree, the close-before-archive order, and what to refuse. It ships in the npm package. Install it per project with skillshare, as for grove-cmux:

```bash
skillshare install github.com/KaxyotiK/grove-multirepo-herdr/skills/grove-herdr --branch "v$(grove-herdr --version)" --kind skill --project
# offline, from the installed package:
skillshare install "$(npm root -g)/grove-multirepo-herdr/skills/grove-herdr" --kind skill --project
```

## Requirements

- Node 24 or newer
- Herdr app (herdr-app 0.1.18 or newer) with herdr-core (`hc`)
- [Grove](https://github.com/KaxyotiK/grove-multirepo) 0.1.1 or newer (`npm install -g grove-multirepo`) for `run`; `open`, `sync`, `status` and `close` read the Trees off disk

## Demo

`scripts/demo.sh start [<dir>]` builds a demo Grove workspace (default `$TMPDIR/grove-herdr-demo`): a Grove `checkout-retry` (a feature) whose Trees are real git worktrees, `frontend` two commits ahead of its upstream. It projects the workspace into the open Herdr window with stand-in agents that report the mockup's states: backend blocked, frontend working, and the lead in the root space idle. `scripts/demo.sh stop [<dir>]` closes its spaces. `DEMO_GROVE=<name>` names the Grove (default `checkout-retry`). It needs `grove-herdr` on PATH (`npm link`) and the Grove layout shown.

## Development

```bash
npm install
npm run verify      # typecheck, build, tests
npm run sync:mods   # after editing mods/grove-spaces/grove.js
```

The suite is offline: Grove fixtures are plain folders and Herdr is a fake `herdr-app`/`hc` (`test/helpers/fake-herdr.mjs`). When `herdr-app` is installed, it also runs `herdr-app check` on both mods, which loads each mod once without touching the window.

## License

MIT — see [LICENSE](LICENSE).
