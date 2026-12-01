/**
 * The error taxonomy.
 *
 * Exit codes are a contract. A code is never reused for a different meaning, and an
 * unclassified failure exits 1 and is a bug in the wrapper. Each class carries a remedy.
 * Codes follow grove-cmux where the meaning carries over; 4 and 13 are left unused.
 */

export const ERROR_CLASSES = {
  E_INTERNAL: {
    code: 1,
    meaning: 'uncaught, unclassified failure inside grove-herdr',
    remedy: 'report this with the stack trace above',
  },
  E_USAGE: {
    code: 2,
    meaning: 'bad flag, missing argument, or unknown command',
    remedy: 'run grove-herdr --help',
  },
  E_HERDR_UNAVAILABLE: {
    code: 3,
    meaning: 'herdr-app is not installed, or its window is not open',
    remedy: 'open the Herdr app, then retry',
  },
  E_HERDR_TARGET: {
    code: 5,
    meaning: 'a space grove-herdr acted on is not where it should be',
    remedy: 'run grove-herdr status to see what exists',
  },
  E_HERDR_COMMAND: {
    code: 6,
    meaning: 'a herdr-app or hc command failed for a reason grove-herdr does not classify',
    remedy: 'check the evidence below; if Herdr is healthy, report this',
  },
  E_HERDR_INCOMPATIBLE: {
    code: 7,
    meaning: 'this herdr-app is below the minimum version or lacks a command grove-herdr calls',
    remedy: 'update the Herdr app to the minimum version named in the evidence',
  },
  E_GROVE_FAILED: {
    code: 8,
    meaning: 'grove exited non-zero',
    remedy: 'run the grove command in the evidence directly and fix what it reports',
  },
  E_GROVE_SCHEMA: {
    code: 9,
    meaning: 'grove emitted output grove-herdr does not understand',
    remedy: 'upgrade grove-herdr, or pin grove to a supported version',
  },
  E_LEDGER: {
    code: 10,
    meaning: 'the projection ledger is unreadable, unparsable, or written by a newer schema',
    remedy: 'upgrade grove-herdr; do not delete the ledger, it is the only record of ownership',
  },
  E_AMBIGUOUS_TARGET: {
    code: 11,
    meaning: 'more than one candidate and nothing named which one',
    remedy: 'name the target exactly',
  },
  E_PRECONDITION: {
    code: 12,
    meaning: 'the world cannot host this command',
    remedy: 'check the path in the evidence exists and is a Grove',
  },
} as const;

export type ErrorClass = keyof typeof ERROR_CLASSES;
export type Evidence = Record<string, unknown>;

export class GroveHerdrError extends Error {
  readonly cls: ErrorClass;
  readonly code: number;
  readonly evidence: Evidence;
  readonly remedy: string;

  constructor(cls: ErrorClass, message: string, evidence: Evidence = {}, remedy?: string) {
    super(message);
    this.name = 'GroveHerdrError';
    this.cls = cls;
    this.code = ERROR_CLASSES[cls].code;
    this.evidence = evidence;
    this.remedy = remedy ?? ERROR_CLASSES[cls].remedy;
  }

  toJSON() {
    return {
      schema: 'grove-herdr.error/1',
      class: this.cls,
      exit_code: this.code,
      message: this.message,
      evidence: this.evidence,
      remedy: this.remedy,
    };
  }

  /** Human form: class line, evidence block, remedy line. */
  toHuman(): string {
    const lines = [`error: ${this.cls} (${this.code}): ${this.message}`];
    const keys = Object.keys(this.evidence);
    if (keys.length > 0) {
      lines.push('evidence:');
      for (const k of keys) lines.push(`  ${k}: ${formatEvidenceValue(this.evidence[k])}`);
    }
    lines.push(`try: ${this.remedy}`);
    return lines.join('\n');
  }
}

function formatEvidenceValue(v: unknown): string {
  if (v === null || v === undefined) return '—';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return JSON.stringify(v);
}

export function isGroveHerdrError(e: unknown): e is GroveHerdrError {
  return e instanceof GroveHerdrError;
}
