# grove-herdr

Project a Grove and its Trees into the [Herdr](https://herdr.dev) desktop app (herdr-app on herdr-core): the Grove as the parent space, one child space per Tree (one per repository), and the Grove's agents grouped together. It ships two Herdr mods (`grove-spaces`, `grove-agents`) and the `grove-herdr` CLI.

Status: **scaffold**. No command is implemented yet; each refuses with exit 2.

This is the Herdr counterpart of [grove-multirepo-cmux](https://github.com/KaxyotiK/grove-multirepo-cmux). Grove is the source of truth; this wrapper does no Git work of its own and never removes a checkout. It lives outside the Grove CLI because Grove's constitution (§III, §VI) excludes sockets, remote control of agent sessions, and projection code from the CLI runtime. It targets the new Herdr app, not the older `herdr` 0.9.x terminal multiplexer.

```
grove-herdr open   [<grove-root>]
grove-herdr sync   [<grove-root>] [--allow-destructive] [--dry-run]
grove-herdr status [<grove-root>] [--json]
grove-herdr close  [<grove-root>] [--dry-run]
grove-herdr run    [<grove-root>] --tree <tree> [--agent <name>] [-- <agent args>...]
```

See [docs/design.md](docs/design.md) for the target layout, how the Herdr app's mods make it possible, and the architecture.

## Requirements

- Node 24 or newer
- Herdr app (herdr-app 0.1.18 or newer) with herdr-core (`hc`)
- [Grove](https://github.com/KaxyotiK/grove-multirepo) (`npm install -g grove-multirepo`) for `run`

## Development

```bash
npm install
npm run verify   # typecheck, build, tests
```

## License

MIT — see [LICENSE](LICENSE).
