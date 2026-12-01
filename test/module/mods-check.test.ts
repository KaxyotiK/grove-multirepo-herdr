import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

// `herdr-app check` loads a mod once and renders it without touching the window.
const available = spawnSync('herdr-app', ['--version'], { encoding: 'utf8' }).status === 0;

for (const mod of ['grove-spaces', 'grove-agents']) {
  test(`herdr-app check passes for ${mod}`, { skip: available ? false : 'herdr-app is not installed' }, () => {
    const dir = new URL(`../../mods/${mod}`, import.meta.url).pathname;
    const r = spawnSync('herdr-app', ['check', dir], { encoding: 'utf8', timeout: 60000 });
    assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
  });
}
