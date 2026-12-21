/** What `audit_start` returns: the checkout, its skills, the method and the hints. */
import { auditRepository } from './scan/auditor.js';
import type { SourceLocation } from './scan/types.js';
import { discoverSkillFiles } from './findings.js';
import { HINT_RULES, METHOD } from './method.js';
import { skillPassages } from './passages.js';
import { formatRange, type FilePassages } from './review.js';
import type { RootSource } from './roots.js';
import { inspectSnapshot } from './security.js';

interface Hint {
  rule: (typeof HINT_RULES)[number];
  doc: string;
  source: string | null;
  explanation: string;
}

export interface StartResult {
  root: string;
  /** Who named the checkout: the user with `--root`, the agent with `root`, the host's roots, or the working directory. */
  rootSource: RootSource;
  commit: string | null;
  dirty: boolean;
  skills: { path: string; references: string[] }[];
  /** `CLAUDE.md` and `AGENTS.md` instruction files, with their reference files. Audited when `skills` is empty or when asked. */
  instructions: { path: string; references: string[] }[];
  /** Each audited file (`skills`, or `instructions` when `skills` is empty), with its passages tied to a test and the rest. */
  passages: FilePassages[];
  /** Skill or instruction files left out because git ignores them; the hints do not read them either. */
  ignored: string[];
  /** What kept skill discovery from reading every file. */
  skillLimits: string[];
  method: readonly string[];
  hints: {
    note: string;
    items: Hint[];
    /** Why the scan stopped or what it left out, when it did. */
    problems: string[];
  } | null;
}

export const HINTS_NOTE =
  'Unverified leads from a static scan. Check each against the code; a hint reaches the review only if you send it as a finding.';

const range = (l: SourceLocation) => formatRange({ path: l.path, start: l.startLine, end: l.endLine });

function scanHints(root: string, ignored: string[], skillPaths?: string[]): NonNullable<StartResult['hints']> {
  try {
    const report = auditRepository({ root, excludeSkillFiles: ignored, ...(skillPaths ? { skillPaths } : {}) });
    const rules = new Set<string>(HINT_RULES);
    const items = report.findings
      .filter((f) => rules.has(f.ruleId))
      .map((f) => ({
        rule: f.ruleId as Hint['rule'],
        doc: range(f.docLocation),
        source: f.sourceLocation ? range(f.sourceLocation) : null,
        explanation: f.explanation,
      }));
    const problems = report.coverage.incompleteAnalysis ? [...new Set(report.coverage.incompleteReasons)] : [];
    return { note: HINTS_NOTE, items, problems };
  } catch (err) {
    return { note: HINTS_NOTE, items: [], problems: [`The static scan failed: ${(err as Error).message}`] };
  }
}

export function startAudit(root: string, hints: boolean, rootSource: RootSource): StartResult {
  const snapshot = inspectSnapshot(root);
  const { skills, instructions, ignored, limits } = discoverSkillFiles(root);
  const targets = skills.length ? skills : instructions;
  const hintPaths = skills.length === 0 && instructions.length > 0 ? instructions.map((i) => i.path) : undefined;
  return {
    root,
    rootSource,
    commit: snapshot.commit,
    dirty: snapshot.dirty,
    skills,
    instructions,
    passages: skillPassages(root, targets),
    ignored,
    skillLimits: limits,
    method: METHOD,
    hints: hints ? scanHints(root, ignored, hintPaths) : null,
  };
}
