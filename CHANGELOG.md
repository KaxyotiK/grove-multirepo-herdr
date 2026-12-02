# Changelog

## 0.2.0 (2026-12-01)

- Focused view: agents outside any Grove list exactly as stock Herdr (no MAIN / WORKTREES); each Grove is a fold with its lead agents, then a fold per Tree with that Tree's agents. Both lists use a `── GROVES ──` separator, and the Grove row's fold chevron sits at the front.
- The demo Grove is a feature, `checkout-retry` (`DEMO_GROVE` picks another), and the demo builds a new Grove inside an existing demo workspace.
- README: a screenshot of the sidebar showing what grove-herdr adds, in place of the private mockup link.

## 0.1.0 (2026-12-01)

- `grove-spaces` mod: a copy of the shipped `spaces` sidebar (herdr-app 0.1.18) that nests each Tree space under its Grove root space, confirmed by the workspace's `.grove/config.json` layout; a non-selectable Grove header when no root space is open; a Grove row with the Grove leaf, "N repos", fold, and the count and most urgent state when folded; a state dot on each Tree row.
- `grove-agents` mod: a copy of the shipped `agents` list. The priority view is sectioned MAIN / one per Grove / WORKTREES, each split by state, with a "1 blocked"-style summary when folded; the grouped view merges a Grove's spaces into one group; rows in a Grove are led by the Tree's repo; `setAgentOrder` follows the displayed order.
- Shared Grove membership module `grove.js`, carried by both mods.
- `grove-herdr open | sync | status | close | run`: grove-cmux's projection engine on Herdr. One observe → classify → execute pass, a ledger written after every `space.new`, nothing adopted by path, close by ledgered id with verification. Drives `herdr-app do space.new | space.close | tab.new` with `focus: false`, `herdr-app ls`, and `hc wait`.
- `grove-herdr install | uninstall`: copy the mods and a cloned `grove` layout into Herdr's home without switching to it; remove only unedited files that install wrote.
- `install --from <layout>` clones a personal layout (such as `lanes`), replacing whatever mod its `agents` block shows.
- Fixes from the live run: `sync`, `run` and `status` keep a Grove opened with `--no-root` without a root space; `close` reports what it closed as `closed`.
- `run` refuses an unknown Tree, and a run with no agent named where grove has no default, before touching Herdr; the build keeps `dist/cli.js` executable, so a linked `grove-herdr` survives a rebuild.
- `grove-herdr` agent skill (`skills/grove-herdr`), shipped in the package.
- `scripts/demo.sh`: the mockup's Grove, live, with stand-in agents. Fix: rows in a Grove's agents section were all prefixed with the section's first repo.
- Grove's own record of a Grove (`.grove/groves/<grove>.json`), when present, orders the Trees by its `treeOrder` and hides a Grove whose state is not `active`; the folder shape alone decides otherwise, as in Grove (which writes no record on `grove new`). Checked against Grove 0.1.1 and 0.3.0.
- The Agents list mirrors it: MAIN, WORKTREES, then a GROVES divider and a section per Grove with the leaf.
- The Spaces list keeps Groves apart from other spaces, under a GROVES section after them.
- Scaffold: package, CLI stub, design document (retargeted to the Herdr desktop app and its mods).
