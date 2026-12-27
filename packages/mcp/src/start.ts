/** What `audit_start` returns: the checkout, its skills, the method and the hints. */
import { auditRepository } from './scan/auditor.js';
import type { SourceLocation } from './scan/types.js';
import { discoverSkillFiles } from './findings.js';
import { HINT_RULES, METHOD } from './method.js';
import { passageSummary, skillPassages } from './passages.js';
import { formatRange, type FilePassages } from './review.js';
import type { RootSource } from './roots.js';
import { hasScopeOptions, selectAuditScope, type AuditSelection, type ScopeOptions } from './scope.js';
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
  /** Explicit scoped or sampled selection when `paths`, `exclude`, or `sample` were passed. */
  selection?: AuditSelection;
  /** Each audited file (`selection.files`, else `skills`, else `instructions`), with its passages tied to a test and the rest. */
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
  'Unverified leads from a static scan (JS/TS only). Check each against the code; a hint reaches the review only if you send it as a finding.';

export const NON_JS_STATIC_HINTS_NOTE =
  'No JS/TS source files found: static hints only inspect JavaScript/TypeScript; audit claims by reading the code directly.';

const range = (l: SourceLocation) => formatRange({ path: l.path, start: l.startLine, end: l.endLine });

function scanHints(
  root: string,
  ignored: string[],
  skillPaths?: string[],
  followReferences = true,
): NonNullable<StartResult['hints']> {
  if (skillPaths && skillPaths.length === 0) {
    return { note: HINTS_NOTE, items: [], problems: [] };
  }
  try {
    const report = auditRepository({
      root,
      excludeSkillFiles: ignored,
      ...(skillPaths ? { skillPaths } : {}),
      followReferences,
    });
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
    if (report.coverage.sourceFilesAnalyzed === 0 && report.coverage.markdownFilesAnalyzed.length > 0) {
      problems.push(NON_JS_STATIC_HINTS_NOTE);
    }
    return { note: HINTS_NOTE, items, problems };
  } catch (err) {
    return { note: HINTS_NOTE, items: [], problems: [`The static scan failed: ${(err as Error).message}`] };
  }
}

export function startAudit(root: string, hints: boolean, rootSource: RootSource, scopeOptions?: ScopeOptions): StartResult {
  const snapshot = inspectSnapshot(root);
  const discovered = discoverSkillFiles(root);
  const { skills, instructions, ignored, limits } = discovered;
  const scoped = hasScopeOptions(scopeOptions);
  const selection = scoped ? selectAuditScope(root, discovered, scopeOptions!) : undefined;
  const targets = skills.length ? skills : instructions;
  const passages = selection ? passageSummary(root, selection.files) : skillPassages(root, targets);
  const hintPaths = selection
    ? selection.files
    : skills.length === 0 && instructions.length > 0
      ? instructions.map((i) => i.path)
      : undefined;
  return {
    root,
    rootSource,
    commit: snapshot.commit,
    dirty: snapshot.dirty,
    skills,
    instructions,
    ...(selection ? { selection } : {}),
    passages,
    ignored,
    skillLimits: limits,
    method: METHOD,
    hints: hints ? scanHints(root, ignored, hintPaths, selection === undefined) : null,
  };
}
