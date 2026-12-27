/**
 * The review: its shape, the diffs of its fixes and the message the agent gets after Proceed.
 * The server builds the review with these functions and the App renders it with them, so this
 * module imports nothing from Node.
 */

/** The names of the server's tools and of its prompt. */
export const TOOL_NAMES = {
  start: 'audit_start',
  check: 'audit_check',
  review: 'audit_review',
} as const;
export const PROMPT_NAME = 'audit' as const;

/** `contradiction`: the code says otherwise. `needs_runtime`: only running the code can settle it. */
export const FINDING_KINDS = ['contradiction', 'needs_runtime'] as const;
export type FindingKind = (typeof FINDING_KINDS)[number];

/** Impact of a finding, from highest to lowest: `blocking` breaks execution or causes wrong behavior; `degraded` partially works or wastes turns; `harmless` is stale wording or a moved path with unchanged behavior. */
export const FINDING_SEVERITIES = ['blocking', 'degraded', 'harmless'] as const;
export type FindingSeverity = (typeof FINDING_SEVERITIES)[number];

const SEVERITY_ORDER: Record<FindingSeverity, number> = {
  blocking: 0,
  degraded: 1,
  harmless: 2,
};

export const severityRank = (severity?: FindingSeverity): number => (severity ? SEVERITY_ORDER[severity] : 3);

/** Stable sort: puts `blocking` first, then `degraded`, then `harmless`. Preserves input order when no finding has a severity. */
export function sortFindingsBySeverity<T extends { input: Pick<FindingInput, 'severity'> }>(findings: readonly T[]): T[] {
  if (!findings.some((f) => f.input.severity !== undefined)) return [...findings];
  return findings
    .map((item, index) => ({ item, index }))
    .sort((a, b) => severityRank(a.item.input.severity) - severityRank(b.item.input.severity) || a.index - b.index)
    .map((x) => x.item);
}

/** The limits `audit_check` and `audit_review` apply. */
export const LIMITS = {
  /** Findings in one `audit_check` call: at least this many. */
  minFindings: 1,
  /** Findings in one call. */
  maxFindings: 50,
  idLength: 64,
  titleLength: 120,
  explanationLength: 1000,
  quoteLength: 500,
  replacementLength: 4000,
  /** Lines one citation may span. */
  citedLines: 60,
  notChecked: 50,
  notCheckedLength: 300,
  /** Maximum entry paths accepted in `auditedFiles`. */
  maxAuditedFiles: 256,
} as const;

/** Why a skill file git ignores is left out: in the method, the text of `audit_start` and a rejection. */
export const IGNORED_REASON = 'a fix or a test there would not reach a clean clone';

/** Lines shown around each change of a diff. */
export const DIFF_CONTEXT = 3;

/** A finding as the agent sends it to `audit_check` and `audit_review`. */
export interface FindingInput {
  id: string;
  kind: FindingKind;
  severity?: FindingSeverity;
  title: string;
  explanation: string;
  /** `path:start-end` in a skill file. */
  doc: string;
  docQuote: string;
  /** `path:start-end` in the code. Required for a `contradiction`. */
  source?: string;
  sourceQuote?: string;
  fix?: { replacement: string };
}

/** Lines of a file, from `start`, as they are on disk. */
export interface CitedLines {
  path: string;
  start: number;
  end: number;
  lines: string[];
}

/** One replacement, reduced to the lines it changes, with the lines around them. */
export interface FixHunk {
  path: string;
  /** First line removed, or the line the added lines go before when none is removed. */
  start: number;
  removed: string[];
  added: string[];
  /** Up to `DIFF_CONTEXT` lines before `start`, from `start - before.length`. */
  before: string[];
  /** Up to `DIFF_CONTEXT` lines after the removed lines. */
  after: string[];
}

export interface ReviewFinding {
  input: FindingInput;
  doc: CitedLines;
  source: CitedLines | null;
  fix: { hunk: FixHunk; diff: string; added: number; removed: number } | null;
}

export interface FileChange {
  path: string;
  findingIds: string[];
  diff: string;
  added: number;
  removed: number;
}

export type PassageKind = 'prose' | 'list-item' | 'table' | 'code';

/** A literal `#heading` target statically found in a local SkillUnit test (not run by this server). */
export interface DeclaredHeadingTarget {
  /** Unit ID when literal, otherwise `null`. */
  unitId: string | null;
  /** Relative path to the test file from the repository root. */
  testFile: string;
  /** 1-based line of the `unit(...)` call. */
  line: number;
  /** Normalized `file#heading` target string. */
  target: string;
  /** Resolved heading hierarchy path inside the Markdown file. */
  sectionPath: string;
  /** Statically observed operations on the targeted section. */
  ops: ('sync-match' | 'sync-code' | 'sync-region' | 'sync-table' | 'sync-list' | 'section-read' | 'section-write')[];
}

/** Reference to a declared heading target matching a specific passage. */
export interface PassageTargetRef {
  unitId: string | null;
  testFile: string;
  line: number;
  target: string;
}

/** A paragraph, a top-level list item, a table or a code block of a skill file. */
export interface Passage {
  /** First and last line, from 1. */
  start: number;
  end: number;
  kind: PassageKind;
  /** Inside a block of SkillUnit markers, or in a file SkillUnit built. */
  tied: boolean;
  /** Statically matched by an unambiguous literal `#heading` target in a local SkillUnit test (unverified: server does not run tests). */
  targeted?: true;
  /** Declared heading targets statically matching this passage. */
  declaredTargets?: PassageTargetRef[];
  /** The first 80 characters of the first line. */
  preview: string;
}

/** The passages of one skill file: how many, how many are tied/targeted, and the rest whose protection is unknown. */
export interface FilePassages {
  /** From the root, with `/`. */
  path: string;
  total: number;
  /** Passages tied by SkillUnit markers or `BUILT_LINE`. */
  tied: number;
  /** Passages not tied by markers/build, but statically matched by an unambiguous literal `#heading` target in a local test (not run). */
  targeted?: number;
  /** Passages with no detected marker, build line, or specific declared heading target (protection unknown). */
  untied: Passage[];
  /** Unambiguous literal `#heading` targets found in local SkillUnit tests for this file (unverified statically). */
  declaredTargets?: DeclaredHeadingTarget[];
  /** SkillUnit built the file from the tests: every passage of it is tied. */
  built?: true;
  /** Why the file was not read, or why no passage of it counts as tied. */
  error?: string;
}

export interface AuditStats {
  /** Number of audited Markdown files in scope. */
  auditedFiles: number;
  /** Number of audited files that had at least one contradiction. */
  staleFiles: number;
  /** Percentage of audited files with at least one contradiction (0 to 100, 1 decimal). */
  staleSharePct: number;
  /** Counts of findings by severity level (for findings that set `severity`). */
  bySeverity: Record<FindingSeverity, number>;
}

export interface AuditReview {
  reviewId: string;
  root: string;
  project: string;
  commit: string | null;
  dirty: boolean;
  findings: ReviewFinding[];
  files: FileChange[];
  notChecked: string[];
  /** Entry or scoped Markdown paths explicitly passed via `auditedFiles`. */
  auditedFiles?: string[];
  /** True when `auditedFiles` was treated as an exact file set without expanding linked references. */
  exactScope?: true;
  /** Summary counts for triage and sampling drift tracking. */
  stats?: AuditStats;
  /** Each audited file and its passages tied to a test, declared via heading targets, or with unknown protection. A review of a server before 0.7 has none. */
  passages?: FilePassages[];
}

/** The commands of the Quick start of SkillUnit's README: the package, then the skill. */
export const QUICK_START_COMMANDS = [
  'npm install --save-dev skillunit',
  'npx skills add https://github.com/Elecash/skillunit --skill skillunit',
] as const;

/** The command whose pass a protected passage needs. */
export const PROOF_COMMAND = 'skillunit check' as const;

/** The last step of the message, for both editing choices, before the report. */
export const OWN_CHECKS =
  "Before you report, run the project's own checks on what you changed (its formatter, linter, type-check and tests, whichever it has) and fix what fails." as const;

/** What Fix only does: zero repo dependencies, applies the accepted Markdown fixes directly. */
export const FIX_UNCHECKED = 'Fix only applies the accepted Markdown replacements with no repo dependencies. Future drift is not checked automatically.' as const;

/** The same, as the App's Fix only says it. */
export const FIX_UNCHECKED_SHORT = 'Apply the accepted Markdown fixes with no dependencies added to your repo. Future drift will not be checked automatically.' as const;

/** The outcomes the App offers after the review, in its order, each with the line under it. */
export const CHOICES = {
  fix_and_protect: {
    title: 'Fix & protect',
    short: 'Apply the fixes and add SkillUnit tests, so the skill stays true to the code. Installs SkillUnit if the project lacks it.',
  },
  fix_and_protect_all: { title: 'Fix & protect all', short: 'Apply the fixes, then tie every passage the code backs to a test. Takes longer.' },
  fix_only: { title: 'Fix only', short: FIX_UNCHECKED_SHORT },
  leave_unchanged: { title: 'Leave unchanged', short: 'Finish without changing any file. Nothing is sent to your agent.' },
} as const;
export type Choice = keyof typeof CHOICES;

/** The buttons that send the message of `buildProtectAllMessage`: after an outcome, and on a review with no finding. */
export const PROTECT_BUTTONS = { rest: 'Protect the rest', all: 'Protect all' } as const;

/** Under the list of files with unknown protection: not every passage can be tied. */
export const UNTIED_NOTE = 'Advice and links stay untied.' as const;

/** Section heading for passages with no statically detected marker, build line, or heading target. */
export const PROTECTION_UNKNOWN_HEADING = 'Protection unknown' as const;

/** Section heading for statically detected `#heading` targets (read-only server never runs tests). */
export const DECLARED_TARGETS_HEADING = 'Declared targets (not run)' as const;

/** Shared agent guidance: inspect and reuse existing SkillUnit tests before adding any new ones. */
export const INSPECT_EXISTING_TESTS =
  'Before adding any new SkillUnit test, inspect existing tests in the repository (including any declared targets listed) and reuse or extend them rather than duplicating tests.' as const;

/** What Fix & protect adds: the new text is built from the code by a test. */
export const PROTECT_CHECKS = 'Fix & protect checks each fixed passage against the code with a SkillUnit test.' as const;

/** Fix & protect: where the tests go. */
export const TESTS_WHERE_CHECKED = "Put the tests where the project's own lint and type-check commands reach them." as const;

/** Fix & protect: the proof in CI, which the agent names and does not add. It follows the sentence on `PROOF_COMMAND`. */
export const PROOF_IN_CI = 'Say which command would run it in CI and where it would go. Do not edit a CI workflow unless the user asks.' as const;

/** A `needs_runtime` finding cannot be accepted; a `contradiction` can. */
export const canAccept = (f: ReviewFinding): boolean => f.input.kind === 'contradiction';

/**
 * The diff of each file for the fixes of `findings`, one entry per file in the order the
 * findings name them. Two fixes close enough to share context lines make one hunk.
 */
export function fileChanges(findings: ReviewFinding[]): FileChange[] {
  const byPath = new Map<string, { ids: string[]; hunks: FixHunk[] }>();
  for (const f of findings) {
    if (!f.fix) continue;
    const entry = byPath.get(f.fix.hunk.path) ?? { ids: [], hunks: [] };
    entry.ids.push(f.input.id);
    entry.hunks.push(f.fix.hunk);
    byPath.set(f.fix.hunk.path, entry);
  }
  return [...byPath].map(([path, { ids, hunks }]) => ({
    path,
    findingIds: ids,
    diff: unifiedDiff(path, hunks),
    added: hunks.reduce((n, h) => n + h.added.length, 0),
    removed: hunks.reduce((n, h) => n + h.removed.length, 0),
  }));
}

/** A unified diff of `hunks`, all of one file and none overlapping. */
export function unifiedDiff(path: string, hunks: FixHunk[]): string {
  const sorted = [...hunks].sort((a, b) => a.start - b.start);
  // Every original line the hunks know, by number: their context and the lines they remove.
  const original = new Map<number, string>();
  for (const h of sorted) {
    h.before.forEach((line, i) => original.set(h.start - h.before.length + i, line));
    h.removed.forEach((line, i) => original.set(h.start + i, line));
    h.after.forEach((line, i) => original.set(h.start + h.removed.length + i, line));
  }
  const out = [`--- a/${path}`, `+++ b/${path}`];
  let shift = 0;
  let i = 0;
  while (i < sorted.length) {
    // Hunks whose context lines meet are one hunk of the diff.
    const group = [sorted[i]!];
    while (i + 1 < sorted.length) {
      const last = group[group.length - 1]!;
      const next = sorted[i + 1]!;
      if (next.start - (last.start + last.removed.length) > 2 * DIFF_CONTEXT) break;
      group.push(next);
      i++;
    }
    i++;
    const first = group[0]!;
    const last = group[group.length - 1]!;
    const from = first.start - first.before.length;
    const to = last.start + last.removed.length + last.after.length - 1;
    const body: string[] = [];
    let oldCount = 0;
    let newCount = 0;
    let line = from;
    for (const h of group) {
      for (; line < h.start; line++) {
        body.push(` ${original.get(line) ?? ''}`);
        oldCount++;
        newCount++;
      }
      for (const removed of h.removed) body.push(`-${removed}`);
      for (const added of h.added) body.push(`+${added}`);
      oldCount += h.removed.length;
      newCount += h.added.length;
      line = h.start + h.removed.length;
    }
    for (; line <= to; line++) {
      body.push(` ${original.get(line) ?? ''}`);
      oldCount++;
      newCount++;
    }
    const oldStart = oldCount === 0 ? from - 1 : from;
    const newStart = newCount === 0 ? from - 1 + shift : from + shift;
    out.push(`@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`, ...body);
    shift += group.reduce((n, h) => n + h.added.length - h.removed.length, 0);
  }
  return out.join('\n');
}

/** `path:start-end`, or `path:start` for one line. */
export const formatRange = (c: { path: string; start: number; end: number }): string =>
  c.start === c.end ? `${c.path}:${c.start}` : `${c.path}:${c.start}-${c.end}`;

/**
 * What the agent does for each passage that Protect the rest, Protect all and Fix & protect all
 * tie to a test, in this order: the first that fits.
 */
export const PROTECT_ALL_METHOD: readonly string[] = [
  'Verify hand-written prose that references code values, flags, URLs, or invariants with nothing to rewrite: target its Markdown heading (`target: "./SKILL.md#section-slug"`, zero HTML comments), read the section through `u.section` (`text`, `codes()`, `urls()`, `codeBlocks()`, `table()`, `listItems()`), and assert against the real code (or turn an existing test into a `unit()` without weakening it).',
  'Sync an executable code example (TS/JS or any language the test runs): wrap the real executed code in `#region skill:<id>` (or `skill:<id>.<suffix>`) inside the test, assert its behavior, and call `u.syncRegion()` on its `#heading` target (`target: "./SKILL.md#section-slug"`, zero HTML comments) so the example type-checks, runs, and stays synced on `--write`.',
  'Sync a code-derived value, table, keyed column, list, or non-executable code block under a Markdown heading: target the most specific subheading (`target: "./SKILL.md#section-slug"`, zero HTML comments) and use `u.syncMatch(pattern, replacement)`, `u.syncTable()` (whole table or `{ keyColumn, column, values }` to keep human columns untouched), `u.syncList()`, or `u.syncCodeBlock()` — only for wholly code-derived values, never to mirror hand-written prose.',
  'Generate a wholly code-derived section or companion reference file: target a `#heading` section (`target: "./SKILL.md#public-api"`) with `u.table()`, `u.list()`, `u.example()`, or `u.markdown()` to own that section body beside hand-written prose, or declare a standalone generated file (such as `references/api.md`) with `setup()`.',
  'Sync a single value with no dedicated heading: use an inline slot (`<!-- su:id -->value<!-- /su -->`) with `u.value()`, keeping surrounding prose in Markdown.',
  'Leave advice, design rationale, links, and facts about external tools untied.',
];

/** Protect the rest: how the units go into the skill and the project, after `PROTECT_ALL_METHOD`. */
export const PROTECT_ALL_THEN: readonly string[] = [
  'Prefer `#heading` targets (`target: "file.md#section-slug"`, zero HTML comments) over comment markers, and never mirror hand-written prose in `sync*` or `u.markdown()`.',
  TESTS_WHERE_CHECKED,
  'For Node test runners (Vitest, `node:test`, Jest, Bun, Mocha, Jasmine, Playwright) using only `target` units, zero-config mode works directly with the runner (`vitest run -u`, `jest -u`, `node --test --test-update-snapshots`, or `SKILLUNIT_WRITE=1` updates synced structures in place) without `skillunit.yaml`; when combining `target` units with generated `setup()` files, configure `skillunit.yaml` and run `skillunit check` / `skillunit check --write`.',
];

/** The report Protect the rest asks for. */
export const PROTECT_ALL_REPORT =
  'Report, for each file, how many passages were tied to a test before and after; the units declared without a test; and what stayed untied, and of which kind.' as const;

/** The lines of a passage once the replacements of `hunks` are applied, and whether one of them changed it. */
function afterFixes(p: Passage, hunks: FixHunk[]): { start: number; end: number; touched: boolean } {
  // Hunks do not overlap one another: each is before the passage, in it, or after it.
  let before = 0;
  let inside = 0;
  let start = p.start;
  let end = p.end;
  let touched = false;
  for (const h of hunks) {
    const delta = h.added.length - h.removed.length;
    // A hunk that removes nothing inserts its lines before `start`.
    const last = h.removed.length ? h.start + h.removed.length - 1 : h.start - 1;
    if (last < p.start) before += delta;
    else if (h.start <= p.end) {
      touched = true;
      start = Math.min(start, h.start);
      end = Math.max(end, last);
      inside += delta;
    }
  }
  return { start: start + before, end: end + before + inside, touched };
}

export interface ProtectAllOptions {
  /** Findings whose replacements the agent applies before it protects the rest: their lines move the passages after them. */
  fixedIds?: readonly string[];
  /** The fixed passages are protected with the fixes, so they are not listed. */
  fixesProtected?: boolean;
  /** Findings the user skipped: whole passages overlapping a skipped finding's original `doc` range are excluded before remapping. */
  skippedIds?: readonly string[];
}

export interface EligibleUntiedFile {
  file: FilePassages;
  /** Line ranges (1-based, after applying `fixedIds` replacements) eligible to protect. */
  ranges: string[];
  /** Number of untied passages excluded because they overlapped a skipped finding in original coordinates. */
  excludedSkipped: number;
  /** Number of untied passages excluded because accepted fixes already protect them (`fixesProtected: true`). */
  excludedProtected: number;
}

const overlaps = (a: { start: number; end: number }, b: { start: number; end: number }): boolean =>
  a.start <= b.end && b.start <= a.end;

/**
 * Shared eligibility logic for visible counts, file selectors, buttons, copy fallback, and agent
 * messages. Excludes whole passages overlapping any skipped finding's original `doc` range BEFORE
 * remapping lines after accepted fixes.
 */
export function eligibleUntiedFiles(
  review: AuditReview,
  options: ProtectAllOptions = {},
  files?: readonly string[],
): EligibleUntiedFile[] {
  const fixedSet = new Set(options.fixedIds ?? []);
  const skippedSet = new Set(options.skippedIds ?? []);
  const acceptedFindings = review.findings.filter((f) => fixedSet.has(f.input.id));
  const skippedFindings = review.findings.filter((f) => skippedSet.has(f.input.id));

  return (review.passages ?? [])
    .filter((f) => (files === undefined || files.includes(f.path)) && f.untied.length > 0)
    .map((file) => {
      const skippedInFile = skippedFindings.filter((f) => f.doc.path === file.path);
      const acceptedInFile = acceptedFindings.filter((f) => f.doc.path === file.path);
      const hunks = acceptedInFile.filter((f) => f.fix).map((f) => f.fix!.hunk);
      let excludedSkipped = 0;
      let excludedProtected = 0;
      const ranges: string[] = [];

      for (const p of file.untied) {
        // 1. Exclude whole passage overlapping a skipped finding in original file coordinates.
        if (skippedInFile.some((f) => overlaps(p, f.doc))) {
          excludedSkipped++;
          continue;
        }
        // 2. Remap lines after accepted fixes and exclude passages already protected by accepted fixes.
        const mapped = afterFixes(p, hunks);
        const touchedByAccepted = mapped.touched || acceptedInFile.some((f) => overlaps(p, f.doc));
        if (touchedByAccepted && options.fixesProtected) {
          excludedProtected++;
          continue;
        }
        ranges.push(mapped.start === mapped.end ? `${mapped.start}` : `${mapped.start}-${mapped.end}`);
      }
      return { file, ranges, excludedSkipped, excludedProtected };
    })
    .filter((entry) => entry.ranges.length > 0);
}

/** Passages that contain BOTH an accepted finding and a skipped finding (in original coordinates). */
function sharedSkippedPassages(
  review: AuditReview,
  accepted: readonly ReviewFinding[],
  skipped: readonly ReviewFinding[],
): Array<{ path: string; start: number; end: number; acceptedIds: string[]; skippedIds: string[] }> {
  if (!accepted.length || !skipped.length) return [];
  const out: Array<{ path: string; start: number; end: number; acceptedIds: string[]; skippedIds: string[] }> = [];
  for (const file of review.passages ?? []) {
    const accInFile = accepted.filter((f) => f.doc.path === file.path);
    const skipInFile = skipped.filter((f) => f.doc.path === file.path);
    if (!accInFile.length || !skipInFile.length) continue;
    for (const p of file.untied) {
      const accHit = accInFile.filter((f) => overlaps(p, f.doc)).map((f) => f.input.id);
      const skipHit = skipInFile.filter((f) => overlaps(p, f.doc)).map((f) => f.input.id);
      if (accHit.length && skipHit.length) {
        out.push({ path: file.path, start: p.start, end: p.end, acceptedIds: accHit, skippedIds: skipHit });
      }
    }
  }
  return out;
}

function formatDeclaredTargetsNote(files: readonly FilePassages[]): string[] {
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const file of files) {
    for (const t of file.declaredTargets ?? []) {
      const key = `${t.testFile}:${t.line}:${t.target}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const id = t.unitId ? `\`${t.unitId}\` in ` : '';
      lines.push(`   - ${id}\`${t.testFile}:${t.line}\` -> \`${t.target}\` (declared, not run)`);
    }
  }
  return lines.length
    ? ['   Existing declared heading targets found statically (not run; inspect and reuse before adding tests):', ...lines]
    : [];
}

function skippedExclusionLine(skipped: readonly ReviewFinding[], label: string): string | null {
  if (!skipped.length) return null;
  const items = skipped.map((f) => `\`${f.input.id}\` (\`${formatRange(f.doc)}\`)`).join(', ');
  return `   ${label}: ${items}.`;
}

const INSTALL_SKILLUNIT = "If the project lacks the package or the skill, install them with the two commands of the Quick start of SkillUnit's README:";

function fileStatusSummary(file: FilePassages): string {
  const parts = [`${file.tied} of ${file.total} passages tied`];
  if (file.targeted) parts.push(`${file.targeted} declared target${file.targeted === 1 ? '' : 's'} (not run)`);
  return parts.join(', ');
}

/** The numbered steps that protect the rest of `files`, from step `from`; empty when no passage is left. */
function protectAllSteps(review: AuditReview, files: readonly string[], options: ProtectAllOptions, from: number, install: boolean): string[] {
  const chosen = eligibleUntiedFiles(review, options, files);
  if (!chosen.length) return [];
  const skipped = review.findings.filter((f) => options.skippedIds?.includes(f.input.id));
  const skipNote = skippedExclusionLine(skipped, 'Excluded skipped findings (leave untouched; do not edit, rewrite, or sync their passages)');
  const declaredNote = formatDeclaredTargetsNote(chosen.map((c) => c.file));
  let n = from;
  return [
    `${n++}. Tie to a SkillUnit test each passage of these files whose protection is unknown, following the SkillUnit skill. ${INSPECT_EXISTING_TESTS} The lines are those of the files${options.fixedIds?.length ? ' once the fixes are applied' : ''}:`,
    ...chosen.map(({ file, ranges }) => `   - \`${file.path}\` (${fileStatusSummary(file)}): ${ranges.join(', ')}`),
    ...(skipNote ? [skipNote] : []),
    ...declaredNote,
    ...(install ? [`   ${INSTALL_SKILLUNIT}`, ...QUICK_START_COMMANDS.map((c) => `   \`${c}\``)] : []),
    `${n++}. For each passage, the first of these that fits:`,
    ...PROTECT_ALL_METHOD.map((step, i) => `   ${String.fromCharCode(97 + i)}. ${step}`),
    `${n++}. ${PROTECT_ALL_THEN.join(' ')} \`${PROOF_COMMAND}\` has to pass. ${PROOF_IN_CI}`,
  ];
}

/**
 * The message for Protect the rest and Protect all: tie the untied passages of `files` to tests.
 * It carries no finding and asks for no check, so it works pasted into another chat. With
 * `fixedIds`, it follows the message of the fixes, and its lines are those after them.
 */
export function buildProtectAllMessage(review: AuditReview, files: readonly string[], options: ProtectAllOptions = {}): string {
  const commit = review.commit ? ` at commit ${review.commit.slice(0, 12)}` : '';
  const steps = protectAllSteps(review, files, options, 1, true);
  const head = `Protect the rest of the skill files of the SkillUnit Audit review ${review.reviewId} of ${review.project}${commit}, in \`${review.root}\`.`;
  if (!steps.length) {
    const hadUntied = (review.passages ?? []).some((f) => files.includes(f.path) && f.untied.length > 0);
    if (hadUntied && options.skippedIds?.length) {
      return `${head}\n\nNo eligible passages remain in the chosen files because the remaining untied passages overlap skipped findings: change nothing.`;
    }
    return `${head}\n\nEvery passage of the chosen files is tied to a test already: change nothing.`;
  }
  const last = steps.filter((l) => /^\d+\. /.test(l)).length + 1;
  return [head, '', ...steps, `${last}. ${OWN_CHECKS} ${PROTECT_ALL_REPORT}`].join('\n');
}

interface HandoffChoice {
  acceptedIds: string[];
  skippedIds: string[];
  /** `fixed`: Fix & protect. `all`: Fix & protect all, which also protects the rest of `files`. */
  protect: 'none' | 'fixed' | 'all';
  /** For `all`: the skill files whose other passages to protect. */
  files?: readonly string[];
}

/**
 * The one message the agent gets for Fix only, Fix & protect or Fix & protect all. It carries the
 * accepted findings whole, so it works pasted into another chat.
 */
export function buildHandoffMessage(review: AuditReview, choice: HandoffChoice): string {
  const accepted = review.findings.filter((f) => choice.acceptedIds.includes(f.input.id));
  const skippedFindings = review.findings.filter((f) => choice.skippedIds.includes(f.input.id));
  const commit = review.commit ? ` at commit ${review.commit.slice(0, 12)}` : '';
  const replaced = accepted.filter((f) => f.input.fix);
  const unreplaced = accepted.filter((f) => !f.input.fix);
  const skipped = choice.skippedIds.length ? `Skipped: ${choice.skippedIds.map((id) => `\`${id}\``).join(', ')}.` : 'Nothing was skipped.';
  const skipExclusion = skippedExclusionLine(skippedFindings, 'Leave skipped findings and any passage containing them untouched — do not edit, rewrite, or sync');
  const shared = sharedSkippedPassages(review, accepted, skippedFindings);
  const lines = [
    `Fix ${accepted.length} finding${accepted.length === 1 ? '' : 's'} of the SkillUnit Audit review ${review.reviewId} of ${review.project}${commit}${choice.protect === 'none' ? '' : choice.protect === 'fixed' ? ', and protect them' : ', protect them, and protect the rest of the skill'}.`,
    '',
    `1. Call \`${TOOL_NAMES.check}\` with these findings first: \`root\` and \`findings\` are in the JSON below. If one is rejected, the repository changed: stop, say so, and audit again.`,
    `2. Apply these replacements and nothing else: each \`fix.replacement\` replaces the lines its \`doc\` cites. ${skipped}`,
    ...replaced.map((f) => `   - \`${f.input.id}\`: ${f.input.doc}`),
    ...unreplaced.map((f) => `   - \`${f.input.id}\`: ${f.input.doc} has no replacement; change only those lines, so they agree with ${f.input.source}.`),
    ...(skipExclusion ? [skipExclusion] : []),
  ];
  if (choice.protect !== 'none') {
    const affectedPaths = new Set(accepted.map((f) => f.doc.path));
    const affectedPassages = (review.passages ?? []).filter((p) => affectedPaths.has(p.path));
    const declaredNote = formatDeclaredTargetsNote(affectedPassages);
    lines.push(
      `3. Protect each fixed passage with SkillUnit, following the SkillUnit skill. ${INSPECT_EXISTING_TESTS} ${INSTALL_SKILLUNIT}`,
      ...QUICK_START_COMMANDS.map((c) => `   \`${c}\``),
      `   The value comes from the project's code, not from the Markdown. Prefer zero-comment \`#heading\` targets (\`target: "file.md#section-slug"\`): Verify prose with \`u.section\` assertions, Sync values/tables/lists/examples with \`u.syncMatch()\` / \`u.syncTable()\` / \`u.syncList()\` / \`u.syncCodeBlock()\` / \`u.syncRegion()\`, or Generate a wholly code-derived section with \`u.table()\` / \`u.list()\` / \`u.markdown()\` (or a standalone reference file with \`setup()\`). Never use assertion-only \`<!-- su:start/end -->\` blocks or mirror hand-written prose in tests. ${TESTS_WHERE_CHECKED}`,
      ...(skippedFindings.length
        ? [
            '   Do not let a broader sync or rewrite touch any skipped content. If an accepted fix shares a passage with a skipped finding, apply only the approved edit and leave the skipped lines untouched.',
            ...shared.map(
              (s) =>
                `   - Shared passage \`${formatRange(s)}\`: apply only the approved edit for ${s.acceptedIds.map((id) => `\`${id}\``).join(', ')}; leave skipped ${s.skippedIds.map((id) => `\`${id}\``).join(', ')} untouched and do not broadly sync this passage.`,
            ),
          ]
        : []),
      ...declaredNote,
      `   \`${PROOF_COMMAND}\` has to pass. ${PROOF_IN_CI} Say what you protected and what you could not.`,
    );
  }
  const rest =
    choice.protect === 'all'
      ? protectAllSteps(
          review,
          choice.files ?? [],
          { fixedIds: accepted.map((f) => f.input.id), fixesProtected: true, skippedIds: choice.skippedIds },
          4,
          false,
        )
      : [];
  lines.push(...rest);
  const next = 3 + (choice.protect === 'none' ? 0 : 1) + rest.filter((l) => /^\d+\. /.test(l)).length;
  lines.push(`${next}. ${OWN_CHECKS} Report what you changed${rest.length ? `. ${PROTECT_ALL_REPORT}` : '.'}`);
  const args = {
    root: review.root,
    findings: accepted.map((f) => f.input),
    ...(review.auditedFiles !== undefined ? { auditedFiles: review.auditedFiles } : {}),
    ...(review.exactScope ? { exactScope: true } : {}),
  };
  lines.push('', fence(JSON.stringify(args, null, 2), 'json'));
  return lines.join('\n');
}

/** A fenced block whose fence is longer than any run of backticks in `text`. */
export function fence(text: string, lang = ''): string {
  const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map((m) => m[0].length));
  const marks = '`'.repeat(longest + 1);
  return `${marks}${lang}\n${text}\n${marks}`;
}
