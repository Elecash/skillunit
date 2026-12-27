/**
 * The deterministic report every `skillunit check` run builds and every reporter prints.
 * `--reporter json` prints this object as-is.
 */
import type { ProofResult } from '../proof/layer.js';
import type { UnitKind } from '../unit/contract.js';

/** Bumped only when a field changes meaning or disappears. */
export const REPORT_SCHEMA = 10;

export type Command = 'check';

export interface CheckReport {
  schema: typeof REPORT_SCHEMA;
  command: Command;
  ok: boolean;
  /** Every unit of the skill, in file order. */
  units?: ReportUnit[];
  proof?: ProofResult;
}

export interface ReportUnit {
  id: string;
  kind: UnitKind;
  /** From the skill folder. */
  file: string;
  /** Line of the unit's heading or marker. */
  line: number;
  /** Proved by a test, or declared with no body. */
  from?: 'test' | 'declared';
  /** Where it is declared, from the skill folder. */
  test?: { file: string; line: number };
}

export const REPORTERS = ['table', 'json', 'junit', 'github'] as const;
export type ReporterName = (typeof REPORTERS)[number];

export interface ReportOptions {
  /** Paths in the output are relative to this folder. */
  cwd: string;
  /** Repository root for GitHub annotations. Defaults to `cwd`. */
  root?: string;
  color: boolean;
  /** Table reporter: one row per unit. */
  compact?: boolean;
}

export function buildReport(command: Command, layers: Omit<CheckReport, 'schema' | 'command' | 'ok'>): CheckReport {
  const ok = layers.proof === undefined || layers.proof.ok;
  return { schema: REPORT_SCHEMA, command, ok, ...layers };
}
