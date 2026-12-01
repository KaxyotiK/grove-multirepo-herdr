#!/usr/bin/env node
/**
 * grove-herdr: project a Grove and its Trees into Herdr workspaces.
 *
 * Scaffold only. The command surface mirrors grove-cmux; no command is implemented yet,
 * and each one refuses with exit 2 rather than pretending to succeed.
 */

import { readFileSync } from 'node:fs';

const COMMANDS = ['open', 'sync', 'status', 'close', 'run'] as const;

const HELP = `grove-herdr — project a Grove and its Trees into Herdr workspaces

Usage:
  grove-herdr open   [<grove-root>]
  grove-herdr sync   [<grove-root>] [--allow-destructive] [--dry-run]
  grove-herdr status [<grove-root>] [--json]
  grove-herdr close  [<grove-root>] [--dry-run]
  grove-herdr run    [<grove-root>] --tree <tree> [--agent <name>] [-- <agent args>...]
  grove-herdr --version | --help

Status: scaffold. No command is implemented yet.
`;

function version(): string {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
    version: string;
  };
  return pkg.version;
}

export function main(argv: string[]): number {
  const [first] = argv;
  if (first === undefined || first === '--help' || first === '-h') {
    process.stdout.write(HELP);
    return 0;
  }
  if (first === '--version' || first === '-V') {
    process.stdout.write(`${version()}\n`);
    return 0;
  }
  if ((COMMANDS as readonly string[]).includes(first)) {
    process.stderr.write(`grove-herdr: '${first}' is not implemented yet\n`);
    return 2;
  }
  process.stderr.write(`grove-herdr: unknown command '${first}'\n${HELP}`);
  return 2;
}

process.exitCode = main(process.argv.slice(2));
