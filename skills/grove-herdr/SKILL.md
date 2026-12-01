---
name: grove-herdr
description: "Operate a Grove's projection into the Herdr app (herdr-app on herdr-core): open, reconcile, inspect, hand an agent task to a Tree, or close its ledger-owned spaces; install or remove the grove-spaces and grove-agents sidebar mods. Select for grove-herdr commands, .grove-herdr/projection.json, the Grove sidebar in Herdr, and archiving or deleting a Grove that is open in Herdr. Do not select for Grove-only work (creating Groves, adding repositories, Git) when no Herdr projection is involved, or for the older herdr 0.9.x multiplexer."
metadata:
  targets: [claude, codex, pi]
---

# grove-herdr

`grove-herdr` shows a Grove in the Herdr desktop app: the Grove root as one space, one space per Tree, and the Grove's agents grouped together in the sidebar. This skill covers a projection's whole life and the sidebar mods. Grove itself (`grove new`, `archive`, `delete`, `sync`) is the `grove` CLI's business; this skill owns the Herdr spaces, the ledger that names them, and the order of Grove-side and Herdr-side steps.

It drives the new Herdr only: `herdr-app` and `hc`. Never use the old `herdr` 0.9.x command, its socket or its plugins.

## The model

1. A **Grove** is one unit of work across several repositories. Each repository's worktree in it is a **Tree**, named `<grove>@<repo>`, by default at `<workspace>/groves/<grove>/trees/<grove>@<repo>`. The Grove root is `<workspace>/groves/<grove>`.
2. `grove-herdr open` makes one Herdr **space** at the Grove root (the lead agent's home) and one per Tree, each with `focus: false`, so the person's window does not move.
3. The **ledger** `<grove-root>/.grove-herdr/projection.json` maps each Tree to its space id and records the root space and the Herdr home. It is the only answer to "did grove-herdr create this space". It is written after every single space it makes.
4. **A path, name or label is never ownership.** A space someone opened at a Tree by hand is `foreign`: reported, never adopted, never closed.
5. **The sidebar mods do not use the ledger.** `grove-spaces` and `grove-agents` decide Grove membership from each space's live folder, matched against the workspace's `.grove/config.json` layout, and refined by Grove's own record `.grove/groves/<grove>.json` when it exists (its `treeOrder` orders the Trees; a non-active state hides the Grove). A Grove opened by hand nests the same way.
6. **The ledger lives inside the Grove.** Archiving moves it to `<workspace>/archives/<grove>`; deleting the Grove destroys it and leaves the spaces with nothing naming them. Every teardown rule below follows from this.

## Set up once

```bash
npm install -g grove-multirepo grove-multirepo-herdr
grove-herdr install --from <layout>        # the layout to clone; default main, e.g. lanes
herdr-app do layout.switch --name grove    # show the Grove sidebar
```

`grove-herdr install` is the only step that writes into Herdr's home (`~/.config/herdr-app`, or `$HERDR_APP_HOME`). It never overwrites a file it did not write and does not switch layout. Changing the person's live window (installing, switching layout, opening spaces) needs their go-ahead. `ctrl-shift-l` or `herdr-app do layout.switch --name <old>` switches back; `ctrl-alt-shift-escape` always restores the default layout. `grove-herdr uninstall` removes only unedited files install wrote and refuses while the Grove layout is shown.

## Commands

```
grove-herdr open      [<grove-root>] [--no-root] [--json]
grove-herdr sync      [<grove-root>] [--allow-destructive] [--dry-run] [--no-root] [--json]
grove-herdr status    [<grove-root>] [--all] [--json]
grove-herdr close     [<grove-root>] [--dry-run] [--forget] [--json]
grove-herdr run       [<grove-root>] --tree <tree> [--agent <name>] [--wait] [-- <agent args>...]
grove-herdr install   [--from <layout>] [--layout <name>] [--dry-run] [--json]
grove-herdr uninstall [--dry-run] [--json]
```

`<grove-root>` defaults to the current folder. `open` and `sync` are the same reconcile pass: additive and idempotent, so a second run makes nothing. `status` issues no mutating command and exits 0 whenever it produced a report; a non-zero exit is always a refusal, never a finding.

## Work in it

```bash
grove-herdr status <root>                 # read-only
grove-herdr status <root> --json          # machine shape
grove-herdr sync   <root> --dry-run       # the plan, executing nothing
grove-herdr sync   <root>                 # additive reconcile
```

Classifications: `present` (ledgered and live), `missing` (sync creates it), `stale` (its Tree is gone from disk; only `sync --allow-destructive` closes it, never the Grove root's space), `closed` (close removed it), `foreign` (at a Tree or the Grove root, not in the ledger: somebody else's), `ignore` (unrelated). Never make grove-herdr adopt a `foreign` space; there is no flag for it, deliberately.

A Grove opened with `--no-root` stays without a root space under `sync`, `run` and `status`; only an explicit `open` adds one.

## Hand a task to an agent

```bash
grove-herdr run <root> --tree <repo> --agent <name> -- 'the whole prompt'
```

It opens the Grove first if needed, then a new tab in the Tree's ledgered space runs `grove agent run <grove> --tree <tree> --agent <name> -- <args>`, without moving the window. Everything after `--` reaches the agent verbatim. `--wait` blocks on `hc wait` until the agent stops working and reports what hc said. It refuses before touching Herdr when the Tree is unknown, the agent is not defined, or no agent is named and grove has no default; read the `try:` line. Run it again for the next task.

## Close a projection

Preview, then run the same command:

```bash
grove-herdr close <root> --dry-run
grove-herdr close <root>
```

It closes exactly the ledgered spaces by id, Trees before the root, then verifies with `herdr-app ls` that they are gone before clearing the ledger. **Closing a space ends every terminal and agent in it**; say so before closing a projection with work running. Checkouts are never touched. A verification failure keeps the ledger so the same command can be retried. `--forget` removes `.grove-herdr` after a verified close.

Before Grove moves or removes the ledger:

```bash
grove-herdr close <root> --dry-run --forget
grove-herdr close <root> --forget
grove archive <grove>        # or plain grove delete <grove>, with its own safety checks
```

If the Grove is already archived, close `<workspace>/archives/<grove>` with `--forget`. Never add Grove's `--allow-destructive-all` to get past a refusal.

## Refuse these

- **Deleting a Grove whose projection is live.** The ledger goes with the folder and the spaces are left with nothing naming them; `close --forget` first.
- **Adopting a space because it sits at the right folder**, by flag or by hand-editing the ledger. A ledger you wrote yourself is not a record of ownership.
- **Deleting the ledger to clear an error.** It is the only record of which spaces grove-herdr owns.
- **Running against another Herdr home.** Space ids belong to one home's window; a ledger from another `HERDR_APP_HOME` is refused. Set `HERDR_APP_HOME` to the recorded home, or close there first.
- **Editing Herdr's shipped mods, `AGENTS.md` or `.d.ts` files.** The Grove mods are separate copies.

## Refusals

Every refusal prints its class, evidence and a `try:` line. Read the `try:` line.

| Exit | Class | What to do |
| --- | --- | --- |
| 2 | `E_USAGE` | Bad flag, command or Tree name; the `try:` line names what exists. |
| 3 | `E_HERDR_UNAVAILABLE` | Open the Herdr app (`herdr-app ls` must answer), or install it. |
| 5 | `E_HERDR_TARGET` | A ledgered space survived close; retry `close`. |
| 6 | `E_HERDR_COMMAND` | A `herdr-app do` command failed; read `error` in the evidence. |
| 7 | `E_HERDR_INCOMPATIBLE` | herdr-app below 0.1.18 or missing a command; update Herdr. |
| 8 | `E_GROVE_FAILED` | Run the grove command in the evidence directly. |
| 10 | `E_LEDGER` | Never delete the ledger; upgrade grove-herdr if it is newer. |
| 11 | `E_AMBIGUOUS_TARGET` | Pass the full Tree name from the evidence. |
| 12 | `E_PRECONDITION` | Not a Grove, no ledger to close, another Herdr home, an undefined agent, or an install conflict: the message says which. |

## Rules

- Inspect with `status` before changing a projection.
- Preview `close` and `sync --allow-destructive` with `--dry-run`.
- Ask before changing the person's live window.
- Close with `--forget` before archive or delete; keep Grove's own refusals.
- Keep the ledger after any failure.
- Report space ids and exit codes when something fails; do not retry a refusal unchanged.
