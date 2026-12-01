# grove-herdr design

Status: initial design, 2026-11-30. Tested against Herdr 0.9.5 (protocol 22) and herdr source at `e8d7d970` (2026-11-20).

## Target layout

`grove new thing --repo frontend --repo backend` should appear in Herdr as:

```text
Spaces
  thing                 2 repos     ← Grove root (lead agent)
    ├ frontend          ↑2  ●       ← Tree thing@frontend
    └ backend               ●       ← Tree thing@backend

Agents
  ▾ MAIN …
  ▾ THING 3                       ← one section per Grove
      Blocked  backend  · Approve migration?
      Working  frontend · Port retry logic to v2
      Idle     thing    · Lead across repos
  ▾ WORKTREES …
```

Collapsed, the Grove row shows its Tree count and the most urgent agent state, and its Agents section shows a one-line summary. Mockup: https://claude.ai/artifact/HUGrSo9EuFpGxV3ukzC1WL (private).

## What Herdr 0.9.5 provides

- **One nesting level, keyed by Git repository.** `src/client/shell/sidebar.rs` (`workspace_entries`) groups workspaces sharing a `worktree.key` (the Git common directory) only when the group has one non-linked checkout (the parent) and at least one linked worktree (the children).
- **Membership only from worktree flows.** Only `worktree.create` / `worktree.open` write a workspace's group membership; `workspace create --cwd` renders flat even at a linked worktree (herdr #6004).
- **Display-only metadata.** `workspace.report_metadata` / `pane.report_metadata` set up to 16 tokens; `[ui.sidebar.spaces] rows` and `[ui.sidebar.agents] rows` can show them as `$name`.
- **Ordering.** `workspace.move` and `workspace.move_block` reorder spaces; `workspace.reordered` fires.
- **Plugins.** Startup and workspace/tab event hooks; actions; panes with `overlay`, `popup`, `split`, `tab`, `zoomed` placement.
- **Agents panel.** Fixed sections; `ui.agent_panel_sort = "spaces" | "priority"`.

## The gap

A Grove's root is not a Git repository, and its Trees are worktrees of *different* repositories, so Herdr cannot nest them under one parent, and the Agents panel cannot get a per-Grove section. Upstream has declined explicit parents as an issue (#6190, closed not-planned 2026-11-25; also #6059, #4138) and pointed to Ideas, where discussion #4513 ("Multi-repo workspaces … grouped under a project", Option B: set a workspace's sidebar parent explicitly) and #5412 (plugins put non-Git checkouts in a group) are open.

## v0.1 scope (buildable today)

1. **Projection engine ported from grove-cmux**: ownership ledger at `<grove-root>/.grove-herdr/projection.json`, one observe → classify → execute pass shared by `status`, `sync --dry-run` and `sync`, nothing adopted by path, ledger written after every creation.
2. **Workspaces**: one for the Grove root (lead) and one per Tree, created through Herdr's socket, kept contiguous with `workspace.move_block`, Grove root first.
3. **Identity tokens**: `grove` (and `grove_tree`) reported on each workspace so `$grove` can be shown in space and agent rows; documented `config.toml` snippets.
4. **`run`**: one task to one agent in one Tree, via `grove agent run` inside a Herdr pane.
5. **`close`**: closes exactly the ledgered workspaces one by one, verifies absence, preserves foreign workspaces.

## Safety rules

- Never call `worktree.remove`; Grove's `archive`/`delete` own removal and its unpushed-work checks.
- Never use `workspace close --group`; it would close unrelated worktree children.
- Labels are not ownership; only the ledger is.
- Rebuild ordering idempotently on every `sync` (Herdr restarts do not preserve plugin-imposed adjacency guarantees).

## When upstream adds explicit parents

Replace step 2's adjacency with a real parent: the Grove root workspace as parent and each Tree as child, which gives native collapse, group close semantics, and the mockup as drawn.

## Packaging: a Herdr plugin plus a CLI

Herdr's plugin guide (`docs/next/website/src/content/docs/plugins.mdx` in herdr source) names plugins as the intended way to add workflows like this one: "Plugins exist so Herdr can stay lean." What it implies for grove-herdr:

- **Ship a `herdr-plugin.toml` at the repository root**, installable with `herdr plugin install KaxyotiK/grove-multirepo-herdr` (GitHub shorthand) and `herdr plugin link .` while developing. `[[build]]` runs `npm ci` and `npm run build` on install. SideRail is the local precedent.
- **Actions** for `open`, `sync` and `close` on the current Grove (context from `HERDR_PLUGIN_CONTEXT_JSON`), bound to keys through `[[keys.command]]` in the user's `config.toml`; plugins cannot declare their own bindings.
- **`[[startup]]` hook** that re-runs `sync` for ledgered Groves after a server restart, restoring order and tokens. The guide requires startup hooks to be one-shot (do the work and exit, not a supervised daemon), and requires plugins to stop any background process before exiting.
- **An optional popup pane** (`placement = "popup"`) as a Grove switcher listing Grove → Tree → agents, Enter to focus. Popups do not change the tiled layout. Native non-terminal plugin UI is not part of plugin v1.
- **Calling Herdr:** "the entire Herdr CLI is the plugin API". Prefer `$HERDR_BIN_PATH … --json` over the raw socket. Exception: `workspace.move` and `workspace.move_block` have no CLI verb (herdr #4138), so ordering needs a raw request on `HERDR_SOCKET_PATH`.
- **State:** the projection ledger stays in the Grove (`<grove-root>/.grove-herdr/`), matching Grove's workspace-local rule. Only Herdr-side preferences go under `HERDR_PLUGIN_STATE_DIR` / `HERDR_PLUGIN_CONFIG_DIR`, never under `HERDR_PLUGIN_ROOT`.
- **The `grove-herdr` CLI stays** for scripts and agents. Plugin actions call the same entry points.
- **Discovery:** public listing in the marketplace needs a public repository with the `herdr-plugin` topic. The repository is private for now.

## Open questions

- Per-repo trunk workspaces (`main@frontend`) as native repo-group parents for each Tree, in addition to or instead of Grove adjacency.
