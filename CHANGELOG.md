# Changelog

## 0.1.0 (unreleased)

- `grove-spaces` mod: a copy of the shipped `spaces` sidebar (herdr-app 0.1.18) that nests each Tree space under its Grove root space, confirmed by the workspace's `.grove/config.json` layout; a non-selectable Grove header when no root space is open; a Grove row with "N repos", fold, and the most urgent state when folded.
- `grove-agents` mod: a copy of the shipped `agents` list whose grouped view merges a Grove's spaces into one group named after the Grove, rows led by the Tree's repo, with `setAgentOrder` following the displayed order.
- Shared Grove membership module `grove.js`, carried by both mods.
- `grove-herdr open | sync | status | close | run`: grove-cmux's projection engine on Herdr. One observe → classify → execute pass, a ledger written after every `space.new`, nothing adopted by path, close by ledgered id with verification. Drives `herdr-app do space.new | space.close | tab.new` with `focus: false`, `herdr-app ls`, and `hc wait`.
- `grove-herdr install | uninstall`: copy the mods and a cloned `grove` layout into Herdr's home without switching to it; remove only unedited files that install wrote.
- Scaffold: package, CLI stub, design document (retargeted to the Herdr desktop app and its mods).
