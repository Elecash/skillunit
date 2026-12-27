/**
 * Validates findings against the checkout as it is now: the schema of an item, the citations,
 * the quotes and the fixes. Nothing is stored; the same input gives the same answer in any process.
 */
import * as z from 'zod';
import { discoverSkillsAndReferences, isInstructionPath, isStandardSkillPath } from './scan/discover.js';
import { createFsRepoReader } from './scan/repo-reader.js';
import { gitIgnoredPaths, readSnapshotFile, resolveScopedRepoPath } from './security.js';
import {
  DIFF_CONTEXT,
  FINDING_KINDS,
  FINDING_SEVERITIES,
  IGNORED_REASON,
  LIMITS,
  type CitedLines,
  type FindingInput,
  type FixHunk,
  type ReviewFinding,
  formatRange,
  unifiedDiff,
} from './review.js';
import { isMarkdownPath } from './scope.js';

const range = 'a path relative to the root, a colon and the 1-based lines: `path:start-end`, or `path:line`';

/** One finding. The tools list it as the schema of an item; each item is checked against it alone. */
export const findingSchema = z.strictObject({
  id: z
    .string()
    .max(LIMITS.idLength)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'a readable slug: lowercase words joined by hyphens')
    .describe('A readable slug, unique in the call, such as `default-retries`.'),
  kind: z
    .enum(FINDING_KINDS)
    .describe('`contradiction` when the code says otherwise; `needs_runtime` for a claim only running the code can settle.'),
  severity: z
    .enum(FINDING_SEVERITIES)
    .optional()
    .describe(
      'Optional impact level for triage: `blocking` (following the doc fails or produces wrong behavior), `degraded` (partially works, misses options, or wastes turns), or `harmless` (code moved or wording drifted with unchanged behavior).',
    ),
  title: z.string().trim().min(1).max(LIMITS.titleLength).describe('Short text.'),
  explanation: z.string().trim().min(1).max(LIMITS.explanationLength).describe('Short text: what the skill says and what the code does.'),
  doc: z.string().describe(`The doc lines: ${range}, in a skill or instruction file.`),
  docQuote: z.string().trim().min(1).max(LIMITS.quoteLength).describe('Words that occur in the `doc` lines.'),
  source: z.string().optional().describe(`The code lines: ${range}. Required for a \`contradiction\`.`),
  sourceQuote: z.string().trim().min(1).max(LIMITS.quoteLength).optional().describe('Words that occur in the `source` lines. Required with `source`.'),
  fix: z
    .strictObject({
      replacement: z.string().max(LIMITS.replacementLength).describe('The exact text that replaces the cited `doc` lines.'),
    })
    .optional()
    .describe('Optional, for a `contradiction`.'),
});

/** The JSON Schema of an item, for the tools' input schemas. */
export function findingJsonSchema(): Record<string, unknown> {
  const { $schema: _, ...schema } = z.toJSONSchema(findingSchema) as Record<string, unknown>;
  return schema;
}

export interface Rejection {
  id: string | null;
  index: number;
  ok: false;
  field: string;
  error: string;
  /** The text at the cited lines now, when the field is a citation or its quote. */
  current?: { path: string; start: number; end: number; text: string; totalLines: number };
}
interface Acceptance {
  id: string;
  index: number;
  ok: true;
}
export type ItemResult = Acceptance | Rejection;

export interface CheckOutcome {
  ok: boolean;
  accepted: number;
  rejected: number;
  results: ItemResult[];
  /** The checked findings, in order, when every item passed. */
  findings: ReviewFinding[];
}

/** The skill and instruction files of a checkout: each `SKILL.md`, `CLAUDE.md` and `AGENTS.md` and the Markdown files they link to, but those git ignores. */
export interface SkillFiles {
  skills: { path: string; references: string[] }[];
  /** `CLAUDE.md` and `AGENTS.md` instruction files and the Markdown files they link to, outside gitignore. */
  instructions: { path: string; references: string[] }[];
  files: Set<string>;
  /** Skill or instruction files discovery found that git ignores: left out, since a clean clone does not have them. */
  ignored: string[];
  limits: string[];
}

function discoverGroup(
  root: string,
  reader: ReturnType<typeof createFsRepoReader>,
  entryMatcher: (relPath: string) => boolean,
  skip: ReadonlySet<string> = new Set(),
) {
  const ignored = new Set<string>();
  const asked = new Set<string>();
  const excluded = () => new Set([...skip, ...ignored]);
  let discovery = discoverSkillsAndReferences(reader, { entryMatcher, exclude: excluded() });
  // Leaving files out can free room under the file limit for files git was not asked about yet.
  for (;;) {
    const fresh = discovery.files.map((f) => f.path).filter((p) => !asked.has(p));
    if (!fresh.length) break;
    fresh.forEach((p) => asked.add(p));
    const found = [...gitIgnoredPaths(root, fresh)];
    if (!found.length) break;
    found.forEach((p) => ignored.add(p));
    discovery = discoverSkillsAndReferences(reader, { entryMatcher, exclude: excluded() });
  }
  const parent = new Map(discovery.files.map((f) => [f.path, f.referencedFrom]));
  const entryOf = (path: string): string => {
    let at = path;
    for (let hops = 0; hops < discovery.files.length; hops++) {
      const from = parent.get(at);
      if (!from) return at;
      at = from;
    }
    return at;
  };
  const entries = discovery.skillsDiscovered.map((path) => ({ path, references: [] as string[] }));
  for (const f of discovery.files) {
    if (f.isEntrySkill) continue;
    entries.find((s) => s.path === entryOf(f.path))?.references.push(f.path);
  }
  return {
    entries,
    files: new Set(discovery.files.map((f) => f.path)),
    ignored: [...ignored].sort(),
    limits: discovery.incompleteReasons,
  };
}

/**
 * The one list `audit_start`, `audit_check` and `audit_review` use. Discovery reads the disk;
 * git, asked once per pass, says which of the files it found are ignored, and a second pass
 * leaves those out so nothing is reached through them. A file that is untracked and not ignored
 * stays; a folder that is not in a Git repository has nothing left out.
 */
export function discoverSkillFiles(root: string): SkillFiles {
  const reader = createFsRepoReader(root);
  const skillGroup = discoverGroup(root, reader, isStandardSkillPath);
  const instructionGroup = discoverGroup(root, reader, isInstructionPath, new Set([...skillGroup.files, ...skillGroup.ignored]));
  return {
    skills: skillGroup.entries,
    instructions: instructionGroup.entries,
    files: new Set([...skillGroup.files, ...instructionGroup.files]),
    ignored: [...new Set([...skillGroup.ignored, ...instructionGroup.ignored])].sort(),
    limits: [...new Set([...skillGroup.limits, ...instructionGroup.limits])],
  };
}

const collapse = (text: string) => text.replace(/\s+/g, ' ').trim();

class FieldError extends Error {
  constructor(
    readonly field: string,
    message: string,
    readonly current?: Rejection['current'],
  ) {
    super(message);
  }
}

function parseRange(field: string, raw: string): { path: string; start: number; end: number } {
  const match = /^(.+):(\d+)(?:-(\d+))?$/.exec(raw.trim());
  if (!match) throw new FieldError(field, `"${raw.slice(0, 80)}" is not ${range}.`);
  const start = Number(match[2]);
  const end = match[3] ? Number(match[3]) : start;
  if (start < 1 || end < start) throw new FieldError(field, `the lines of "${raw.slice(0, 80)}" must start at 1 or later and end at or after their start.`);
  if (end - start + 1 > LIMITS.citedLines) throw new FieldError(field, `"${raw.slice(0, 80)}" cites ${end - start + 1} lines; cite ${LIMITS.citedLines} at most.`);
  return { path: match[1]!.trim(), start, end };
}

export interface AuditedScope {
  auditedFiles: string[];
  exactScope: boolean;
  entries: { path: string; references: string[] }[];
  allowedFiles: Set<string>;
}

/**
 * Validates and resolves an explicit `auditedFiles` list against the checkout, deduplicating paths
 * and enforcing path/gitignore safeguards. When `exactScope` is `true` (or when any path is outside
 * the standard discovered entry list), scopes strictly to the exact listed files without expanding
 * linked references. Legacy callers omitting `exactScope` with standard entries keep entry expansion.
 */
export function resolveAuditedEntries(
  root: string,
  rawAuditedFiles: readonly string[],
  skillFiles: SkillFiles,
  exactScope = false,
): { ok: true; scope: AuditedScope } | { ok: false; errors: string[] } {
  const allEntries = [...skillFiles.skills, ...skillFiles.instructions];
  const entrySet = new Set(allEntries.map((e) => e.path));

  const normalizedPaths: { raw: string; path: string }[] = [];
  const seen = new Set<string>();
  const errors: string[] = [];

  for (const raw of rawAuditedFiles) {
    let normalizedRel: string;
    try {
      normalizedRel = resolveScopedRepoPath(root, raw).normalizedRel;
    } catch (err) {
      errors.push(`Invalid \`auditedFiles\` path "${raw}": ${(err as Error).message}`);
      continue;
    }
    if (!seen.has(normalizedRel)) {
      seen.add(normalizedRel);
      normalizedPaths.push({ raw, path: normalizedRel });
    }
  }

  const ignoredSet = new Set<string>([
    ...skillFiles.ignored,
    ...gitIgnoredPaths(root, normalizedPaths.map((n) => n.path)),
  ]);

  const selected: string[] = [];
  let hasNonEntryFile = false;

  for (const { path: normalizedRel } of normalizedPaths) {
    if (ignoredSet.has(normalizedRel)) {
      errors.push(`"${normalizedRel}" in \`auditedFiles\` is left out because git ignores it: ${IGNORED_REASON}.`);
      continue;
    }
    if (!entrySet.has(normalizedRel)) {
      if (!isMarkdownPath(normalizedRel)) {
        errors.push(`"${normalizedRel}" in \`auditedFiles\` is not a Markdown (\`.md\`) file.`);
        continue;
      }
      if (readSnapshotFile(root, normalizedRel, null) === null) {
        errors.push(`"${normalizedRel}" in \`auditedFiles\` is not a readable file in the checkout.`);
        continue;
      }
      hasNonEntryFile = true;
    }
    selected.push(normalizedRel);
  }

  if (errors.length) return { ok: false, errors };
  if (!selected.length) {
    return { ok: true, scope: { auditedFiles: [], exactScope: Boolean(exactScope), entries: [], allowedFiles: new Set() } };
  }

  // Exact file scope when explicitly requested (`exactScope: true`) or when auditing custom/sampled Markdown files.
  if (exactScope || hasNonEntryFile) {
    return {
      ok: true,
      scope: {
        auditedFiles: selected,
        exactScope: true,
        entries: selected.map((path) => ({ path, references: [] })),
        allowedFiles: new Set(selected),
      },
    };
  }

  const reader = createFsRepoReader(root);
  const selectedSet = new Set(selected);
  const unselectedEntries = allEntries.map((e) => e.path).filter((p) => !selectedSet.has(p));
  const ignored = new Set<string>(ignoredSet);
  const asked = new Set<string>();
  const excluded = () => new Set([...unselectedEntries, ...ignored]);
  let discovery = discoverSkillsAndReferences(reader, { explicitSkillPaths: selected, exclude: excluded() });
  for (;;) {
    const fresh = discovery.files.map((f) => f.path).filter((p) => !asked.has(p));
    if (!fresh.length) break;
    fresh.forEach((p) => asked.add(p));
    const found = [...gitIgnoredPaths(root, fresh)];
    if (!found.length) break;
    found.forEach((p) => ignored.add(p));
    discovery = discoverSkillsAndReferences(reader, { explicitSkillPaths: selected, exclude: excluded() });
  }

  const parent = new Map(discovery.files.map((f) => [f.path, f.referencedFrom]));
  const entryOf = (path: string): string => {
    let at = path;
    for (let hops = 0; hops < discovery.files.length; hops++) {
      const from = parent.get(at);
      if (!from) return at;
      at = from;
    }
    return at;
  };
  const entries = selected.map((path) => ({ path, references: [] as string[] }));
  for (const f of discovery.files) {
    if (f.isEntrySkill) continue;
    entries.find((s) => s.path === entryOf(f.path))?.references.push(f.path);
  }
  return {
    ok: true,
    scope: {
      auditedFiles: selected,
      exactScope: false,
      entries,
      allowedFiles: new Set(discovery.files.map((f) => f.path)),
    },
  };
}

/** Reads the cited lines; throws a `FieldError` with what is there now when they are not all there. */
function readCited(
  root: string,
  field: string,
  raw: string,
  skillFiles?: SkillFiles,
  scope?: Pick<AuditedScope, 'auditedFiles' | 'allowedFiles'>,
): CitedLines & { all: string[] } {
  const cited = parseRange(field, raw);
  let path: string;
  try {
    path = resolveScopedRepoPath(root, cited.path).normalizedRel;
  } catch (err) {
    throw new FieldError(field, (err as Error).message);
  }
  if (skillFiles?.ignored.includes(path)) {
    throw new FieldError(field, `"${path}" is left out because git ignores it: ${IGNORED_REASON}.`);
  }
  if (scope && !scope.allowedFiles.has(path)) {
    const detail = scope.auditedFiles.length
      ? `The selected \`auditedFiles\` paths are: ${scope.auditedFiles.join(', ')}. Include it in \`auditedFiles\` or remove the finding.`
      : 'An empty `auditedFiles` selection includes no documents; pass the audited file paths or send no findings.';
    throw new FieldError(field, `"${path}" is outside the selected \`auditedFiles\` scope. ${detail}`);
  }
  if (!scope && skillFiles && !skillFiles.files.has(path)) {
    const { files } = skillFiles;
    throw new FieldError(
      field,
      `"${path}" is not a skill or instruction file. ${files.size ? `The auditable files are: ${[...files].join(', ')}.` : 'This checkout has no skill or instruction files.'}`,
    );
  }
  const content = readSnapshotFile(root, path, null);
  if (content === null) throw new FieldError(field, `"${path}" is not a readable file in the checkout.`);
  const all = content.split(/\r?\n/);
  if (all.length > 1 && all[all.length - 1] === '') all.pop();
  if (cited.end > all.length) {
    const start = Math.min(cited.start, all.length);
    throw new FieldError(field, `"${path}" has ${all.length} lines; the citation ends at line ${cited.end}.`, {
      path,
      start,
      end: all.length,
      text: all.slice(start - 1).join('\n'),
      totalLines: all.length,
    });
  }
  return { path, start: cited.start, end: cited.end, lines: all.slice(cited.start - 1, cited.end), all };
}

function checkQuote(field: string, quote: string, cited: CitedLines & { all: string[] }): void {
  if (!collapse(cited.lines.join('\n')).includes(collapse(quote))) {
    throw new FieldError(field, `the quote does not occur in ${cited.path}:${cited.start}-${cited.end} (whitespace collapsed). The lines hold the text in \`current\`.`, {
      path: cited.path,
      start: cited.start,
      end: cited.end,
      text: cited.lines.join('\n'),
      totalLines: cited.all.length,
    });
  }
}

/** The replacement reduced to the lines it changes: equal lines at both ends are context. */
function buildHunk(doc: CitedLines & { all: string[] }, replacement: string): FixHunk {
  const added = replacement.replace(/\r?\n$/, '').split(/\r?\n/);
  if (replacement === '') added.length = 0;
  const removed = [...doc.lines];
  let start = doc.start;
  while (removed.length && added.length && removed[0] === added[0]) {
    removed.shift();
    added.shift();
    start++;
  }
  while (removed.length && added.length && removed[removed.length - 1] === added[added.length - 1]) {
    removed.pop();
    added.pop();
  }
  if (!removed.length && !added.length) {
    throw new FieldError('fix.replacement', 'the replacement is the text the cited lines already hold.');
  }
  const before = doc.all.slice(Math.max(0, start - 1 - DIFF_CONTEXT), start - 1);
  const afterFrom = start - 1 + removed.length;
  const after = doc.all.slice(afterFrom, afterFrom + DIFF_CONTEXT);
  return { path: doc.path, start, removed, added, before, after };
}

function checkOne(
  root: string,
  raw: unknown,
  skillFiles: SkillFiles,
  scope?: Pick<AuditedScope, 'auditedFiles' | 'allowedFiles'>,
): ReviewFinding {
  const parsed = findingSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!;
    const unknownKey = issue.code === 'unrecognized_keys' ? issue.keys[0] : undefined;
    const field = unknownKey ?? (issue.path.length ? issue.path.join('.') : 'finding');
    throw new FieldError(field, unknownKey ? `"${unknownKey}" is not a field of a finding.` : issue.message);
  }
  const input = parsed.data as FindingInput;
  const doc = readCited(root, 'doc', input.doc, skillFiles, scope);
  checkQuote('docQuote', input.docQuote, doc);
  if (input.kind === 'contradiction' && (input.source === undefined || input.sourceQuote === undefined)) {
    throw new FieldError(input.source === undefined ? 'source' : 'sourceQuote', 'a contradiction cites the code that contradicts the skill, with `source` and `sourceQuote`.');
  }
  if ((input.source === undefined) !== (input.sourceQuote === undefined)) {
    throw new FieldError(input.source === undefined ? 'source' : 'sourceQuote', '`source` and `sourceQuote` go together.');
  }
  let source: ReturnType<typeof readCited> | null = null;
  if (input.source !== undefined) {
    source = readCited(root, 'source', input.source);
    checkQuote('sourceQuote', input.sourceQuote!, source);
  }
  if (input.fix && input.kind !== 'contradiction') {
    throw new FieldError('fix', 'only a contradiction has a fix: a claim that needs runtime cannot be accepted.');
  }
  const hunk = input.fix ? buildHunk(doc, input.fix.replacement) : null;
  const cited = (c: typeof doc): CitedLines => ({ path: c.path, start: c.start, end: c.end, lines: c.lines });
  return {
    input: { ...input, doc: formatRange(doc), ...(source ? { source: formatRange(source) } : {}) },
    doc: cited(doc),
    source: source ? cited(source) : null,
    fix: hunk ? { hunk, diff: unifiedDiff(hunk.path, [hunk]), added: hunk.added.length, removed: hunk.removed.length } : null,
  };
}

/** Checks each item on its own against the checkout at `root`. */
export function checkFindings(
  root: string,
  items: unknown[],
  skillFiles = discoverSkillFiles(root),
  scope?: Pick<AuditedScope, 'auditedFiles' | 'allowedFiles'>,
): CheckOutcome {
  const results: ItemResult[] = [];
  const findings: ReviewFinding[] = [];
  const seen = new Set<string>();
  items.forEach((raw, index) => {
    const rawId = raw && typeof raw === 'object' && typeof (raw as { id?: unknown }).id === 'string' ? (raw as { id: string }).id : null;
    try {
      if (rawId !== null && seen.has(rawId)) throw new FieldError('id', `"${rawId}" is the id of an earlier finding in this call.`);
      if (rawId !== null) seen.add(rawId);
      findings.push(checkOne(root, raw, skillFiles, scope));
      results.push({ id: rawId!, index, ok: true });
    } catch (err) {
      if (!(err instanceof FieldError)) throw err;
      results.push({ id: rawId, index, ok: false, field: err.field, error: err.message, ...(err.current ? { current: err.current } : {}) });
    }
  });
  const rejected = results.filter((r) => !r.ok).length;
  return { ok: rejected === 0, accepted: results.length - rejected, rejected, results, findings: rejected ? [] : findings };
}
