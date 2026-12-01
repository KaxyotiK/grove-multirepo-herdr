/**
 * Folder resolution for reporting.
 *
 * A space's folder can be a subfolder of a Tree, so `git rev-parse --show-toplevel` maps it
 * back to the Tree for the report. This never adopts: path resolution proves the path, not
 * ownership, and a space becomes grove-herdr's by being created by it and by nothing else.
 */

import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';

const cache = new Map<string, string | null>();

export function resolveWorktree(dir: string | null | undefined): string | null {
  if (!dir) return null;
  if (cache.has(dir)) return cache.get(dir) ?? null;
  let result: string | null = null;
  try {
    const out = execFileSync('git', ['-C', dir, 'rev-parse', '--show-toplevel'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    result = realpathQuiet(out.trim());
  } catch {
    result = null;
  }
  cache.set(dir, result);
  return result;
}

export function realpathQuiet(p: string | null | undefined): string | null {
  if (!p) return null;
  try {
    return realpathSync(p);
  } catch {
    return p;
  }
}
