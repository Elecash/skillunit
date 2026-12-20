/**
 * The file a test leaves for each unit it declares: the contract between the tests and
 * `skillunit proof`. One JSON object per file, in the `proof.units` folder of the nearest
 * `skillunit.yaml`, under any name that ends in `.json`. A test in another language writes the
 * same object.
 *
 * When the body passed:
 *
 * ```json
 * {
 *   "skillunit": 2,
 *   "status": "passed",
 *   "id": "default-timeout",
 *   "kind": "fact",
 *   "file": "src/tinyfetch.test.ts",
 *   "line": 145,
 *   "test": "fact default-timeout: 10 seconds (`timeout: 10000`), for every method.",
 *   "when": "the user asks how long a request waits by default.",
 *   "value": "10 seconds (`timeout: 10000`), for every method.",
 *   "unknown": "tinyfetch has no separate connect timeout; say so instead of inventing one.",
 *   "values": { "seconds": 10 },
 *   "ask": [
 *     {
 *       "id": "default-timeout",
 *       "scenario": "The user asks how long a request waits when the code sets nothing.",
 *       "question": "What should the agent answer?",
 *       "options": { "right": "10 seconds", "longer": "30 seconds" },
 *       "expect": "right"
 *     }
 *   ],
 *   "examples": []
 * }
 * ```
 *
 * `ask` holds the questions for the decision model, in the form `unit()` takes them: one question
 * or a list, with or without `id`. SkillUnit checks them again when it reads the record.
 *
 * A unit no test proves has `"body": false`: it was declared with no body, or its body made no
 * assertion and only showed blocks with `u.example`, which are then in `examples`.
 *
 * A question about the prose of a file, declared with `ask()`, leaves `"kind": "question"`, its
 * own `id`, the built file it is about in `skillFile`, and itself in `ask`:
 *
 * ```json
 * {
 *   "skillunit": 2,
 *   "status": "passed",
 *   "kind": "question",
 *   "id": "which-file-for-retries",
 *   "file": "src/skill.test.ts",
 *   "line": 12,
 *   "test": "question which-file-for-retries: Which file does the agent read?",
 *   "skillFile": "SKILL.md",
 *   "ask": [{ "id": "which-file-for-retries", "scenario": "…", "question": "…", "options": ["retries", "errors"], "expect": "retries" }]
 * }
 * ```
 *
 * When a test threw, or its spec has a mistake, the same `skillunit`, `id`, `file`, `line` and
 * `test`, with `"status": "failed"` and the error's message in `error`; a question keeps
 * `"kind": "question"`. A skipped test leaves nothing.
 *
 * `file` is the test file, from the folder of `skillunit.yaml`, with `/`; `line` is where the
 * unit is declared, from 1. This module imports nothing, so a runner in a browser can use it.
 */

/** Bumped when a field changes meaning or disappears. */
export const UNIT_CONTRACT = 2;

export type UnitKind = 'rule' | 'decision' | 'fact';

/** A path of a decision: `- **<path>** — <when>`. Its example is the region `skill:<id>.<path>`. */
export interface UnitPath {
  path: string;
  when: string;
}

/** What a test declares about its unit. The kind follows from the keys: `do`, `value` or `decide`. */
export type UnitSpec = UnitContent & (
  | { target?: never; when: string }
  | {
      /** Markdown path inside the skill folder. The unit id selects the block. */
      target: string;
      when?: string;
    }
);

interface UnitContent {
  /** A rule: what the agent does. */
  do?: string;
  /** A fact: what the agent states. The body may set it instead, with `u.value(text)`. */
  value?: string;
  /** A decision: the text after `Decide:`, if any. Its paths are in `paths`. */
  decide?: string;
  /** A decision: one item per path. */
  paths?: UnitPath[];
  /** A fact: what to say when the value is not known. */
  unknown?: string;
  /** A rule or a decision: the case where it still applies. */
  evenWhen?: string;
  /** Named values the text of the unit states: each number in it is one of them. */
  values?: Record<string, UnitScalar>;
  /** Questions for the decision model about this unit: one, or a list. */
  ask?: UnitQuestion | UnitQuestion[];
}

/**
 * A question for the decision model: given the skill and `scenario`, does it answer `expect`?
 * SkillUnit asks it after the build. The test runner never does.
 */
export interface UnitQuestion {
  /** Defaults to the unit's id for its first question, then `<unit id>.2`, `<unit id>.3`. */
  id?: string;
  /** The situation, or several phrasings of it. Each is asked on its own; the question passes when most of them pass. */
  scenario: string | string[];
  question: string;
  /** Labels and what each means, or labels alone. Without options, the question is yes or no. */
  options?: Record<string, string | null> | string[];
  /** An option, `none` (SkillUnit adds it to every question with options), or `yes` or `no`. */
  expect: string;
  /** Other files of the skill the model reads too: `all`, a path, or a list of paths inside the skill folder. */
  with?: string | string[];
  /** Headings of the built file to cut out for the model. Without it, the model reads the whole file. */
  section?: string | string[];
}

/** Ask about a built file or about a JSON snapshot produced by the test. */
export interface AskSpec extends Omit<UnitQuestion, 'id'> {
  /** Defaults to the current setup, then SKILL.md, unless state is given. */
  file?: string;
  /** A JSON value or a function that returns one, synchronously or asynchronously. */
  state?: unknown;
  /** Display name for state. Defaults to the declaring test file. */
  label?: string;
}

/** A question as the helper writes it: with its id. */
export interface AskedQuestion extends UnitQuestion {
  id: string;
}

export type UnitScalar = string | number | boolean;

/** A block the body produced, with `u.example(lang, text, title?)`. */
export interface UnitExample {
  lang: string;
  text: string;
  /** Optional label shown in bold above the fenced code block (`**Title**`). */
  title?: string;
}

export interface UnitExampleOptions {
  /** Optional label shown in bold above the fenced code block (`**Title**`). */
  title?: string;
}

/** A Markdown table produced by a test with `u.table(spec)`. */
export interface UnitTable {
  headers: string[];
  rows: string[][];
  /** Optional label shown in bold above the table (`**Title**`). */
  title?: string;
}

export interface UnitTableSpec {
  /** Column headers (non-empty single-line strings). */
  headers: readonly string[];
  /** Body rows matching `headers.length` (single-line strings or finite numbers). */
  rows: readonly (readonly (string | number)[])[];
  /** Optional label shown in bold above the table (`**Title**`). */
  title?: string;
}

/** A Markdown list produced by a test with `u.list(items, options?)`. */
export interface UnitList {
  items: string[];
  ordered?: true;
  /** Optional label shown in bold above the list (`**Title**`). */
  title?: string;
}

export interface UnitListOptions {
  /** Render as a numbered list (`1. ...`) instead of bullets (`- ...`). */
  ordered?: boolean;
  /** Optional label shown in bold above the list (`**Title**`). */
  title?: string;
}

interface RecordBase {
  skillunit: typeof UNIT_CONTRACT;
  id: string;
  /** The test file. The writer makes it relative to the folder of `skillunit.yaml`. */
  file: string;
  /** Line where the unit is declared, from 1. */
  line: number;
  /** The title the test was registered with. */
  test: string;
}

/** Where a unit or a question goes: the file of the skill, by the id of its `setup()`, and its place there. */
interface Placed {
  /** The id of the `setup()` declared last before it in its test file. Absent with none. */
  setup?: string;
  /** Its place among the units of that file, from 0, in the order they are declared. */
  order?: number;
}

export interface SyncCodeBlockOp {
  kind: 'code-block';
  /** Lowercased fence language tag (or `""` for untagged fences). */
  lang: string;
  /** Desired code body inside the fence (normalized LF, no trailing newline). */
  code: string;
  /** 0-based index among matching fenced code blocks in the heading section. */
  index: number;
}

export interface SyncTableFullOp {
  kind: 'table';
  /** Column headers for the full table. */
  headers: string[];
  /** Body rows (same width as `headers`). */
  rows: string[][];
  /** 0-based table index in the heading section. */
  index: number;
}

export interface SyncTableColumnOp {
  kind: 'table-column';
  /** Header name (case-insensitive) or 0-based column index used to match rows. */
  keyColumn: string | number;
  /** Header name (case-insensitive) or 0-based column index whose cells are synced. */
  column: string | number;
  /** Map from row key (backtick-stripped or trimmed) to the desired raw Markdown cell text. */
  values: Record<string, string>;
  /** 0-based table index in the heading section. */
  index: number;
}

export interface SyncListOp {
  kind: 'list';
  /** Desired list item texts (without leading `- ` or `1. `; existing list style is preserved). */
  items: string[];
  /** 0-based list index in the heading section. */
  index: number;
}

export interface SyncRegionOp {
  kind: 'region';
  /** `#region skill:<region>` id to read from the test file (`<unit-id>` or `<unit-id>.<suffix>`). */
  region: string;
  /** Optional lowercased fence language filter (when omitted, matches any fence language). */
  lang?: string;
  /** 0-based index among matching fenced code blocks in the heading section. */
  index: number;
}

export interface SyncRegionOptions {
  /** Optional suffix for `#region skill:<unit-id>.<region>`; omit to use `#region skill:<unit-id>`. */
  region?: string;
  /** Optional fence language filter (e.g. `'ts'`, `'tsx'`, `'js'`). Omit to match any fence language. */
  lang?: string;
  /** 0-based index among matching fenced code blocks in the heading section (default `0`). */
  index?: number;
}

export interface SyncMatchOp {
  kind: 'match';
  /** Regular expression source matched within each line of the targeted `#heading` section. */
  pattern: string;
  /** Optional regex flags (`i`, `u`, `v`). */
  flags?: string;
  /** Exact single-line replacement text the matched span must equal. */
  replacement: string;
  /** When `true`, matches and syncs every occurrence in the section instead of requiring a single unique match. */
  all?: true;
}

export interface SyncMatchOptions {
  /** Match and sync every occurrence in the section instead of requiring a single unique match (default `false`). */
  all?: boolean;
}

export type SectionSyncOp = SyncCodeBlockOp | SyncTableFullOp | SyncTableColumnOp | SyncListOp | SyncRegionOp | SyncMatchOp;

export type SyncTableSpec =
  | {
      /** Column headers for a full-table sync. */
      headers: readonly string[];
      /** Body rows for a full-table sync. */
      rows: readonly (readonly (string | number)[])[];
      /** 0-based table index in the heading section (default `0`). */
      index?: number;
    }
  | {
      /** Header name or 0-based index of the column used to match existing rows. */
      keyColumn: string | number;
      /** Header name or 0-based index of the column to sync in place without touching other columns. */
      column: string | number;
      /** Map from row key to the desired raw Markdown cell text. */
      values: Record<string, string | number>;
      /** 0-based table index in the heading section (default `0`). */
      index?: number;
    };

export interface PassedUnit extends RecordBase, Placed {
  target?: string;
  status: 'passed';
  kind: UnitKind;
  /** `false` when no test proves the unit: declared with no body, or a body that only showed blocks. */
  body?: false;
  /** `true` when `u.value()` received a numeric or boolean scalar directly from code. */
  scalar?: true;
  /** `true` when a heading `target` unit verified the Markdown section via `u.section` without replacing it. */
  verified?: true;
  /** Structured elements to check and auto-update (`--write`) inside a `#heading` target without HTML comments. */
  sync?: SectionSyncOp[];
  /** Expected items for a table-column (`| Col <!-- su:id --> |`) or list (`<!-- su:id -->`) target slot. */
  items?: string[];
  /** Whether `items` must appear in the exact order given. */
  ordered?: true;
  when?: string;
  do?: string;
  value?: string;
  decide?: string;
  paths?: UnitPath[];
  unknown?: string;
  evenWhen?: string;
  values?: Record<string, UnitScalar>;
  ask?: AskedQuestion[];
  /** The blocks of `u.example`, in the order of the calls: a command, a config, an output. A unit with no body has none. */
  examples: UnitExample[];
  /** Markdown tables produced by `u.table()` (for generated `setup()` units). */
  tables?: UnitTable[];
  /** Markdown lists produced by `u.list()` (for generated `setup()` units). */
  lists?: UnitList[];
}

export interface FailedUnit extends RecordBase, Placed {
  target?: string;
  status: 'failed';
  /** Set when the record is of a question declared with `ask()`, or of a file declared with `setup()`. */
  kind?: 'question' | 'file';
  /** The message of what the body or the spec threw. */
  error: string;
  /** The questions of a unit whose test failed, when its spec has them: the report counts them as left out. */
  ask?: AskedQuestion[];
}

/** What `ask()` leaves. */
export type QuestionSource = { skillFile: string } | { state: unknown; label?: string };

export type PassedQuestion = RecordBase & Placed & QuestionSource & {
  status: 'passed';
  kind: 'question';
  ask: AskedQuestion[];
};

/** What `setup(id, spec)` takes: a file of the skill, its heading, its row in the index and its line. */
export interface SetupSpec {
  /** The path of the file in the skill folder, such as `features/retries.md`. */
  file: string;
  /** Its heading: `# <title>`. */
  title: string;
  /** Its row in the index of `SKILL.md` (or `index`): the task that sends the agent to it. `SKILL.md` has none. */
  when?: string;
  /** One line under the title: what the file is about. */
  description: string;
  /** `SKILL.md` only: the frontmatter of the skill. */
  frontmatter?: { name: string; description: string };
  /** Built Markdown file whose `## Where to look` table lists this file (defaults to `SKILL.md`). */
  index?: string;
}

/** What `setup()` leaves: `file` is the test file, as in every record, and `skillFile` the path in the skill. */
export interface PassedFile extends RecordBase, Omit<SetupSpec, 'file'> {
  status: 'passed';
  kind: 'file';
  skillFile: string;
}

export type UnitRecord = PassedUnit | FailedUnit | PassedQuestion | PassedFile;

/** A unit id: kebab-case. */
export const UNIT_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** The name of a path of a decision, or of a value. */
export const UNIT_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/i;

/** The id of a question: kebab-case words, and `.` before the number of a default id. */
export const QUESTION_ID = /^[a-z0-9]+(?:[-.][a-z0-9]+)*$/;
/** The option SkillUnit adds to every question with options. A question may expect it, not list it. */
export const NONE = 'none';

export const SPEC_KEYS = ['target', 'when', 'do', 'value', 'decide', 'paths', 'unknown', 'evenWhen', 'values', 'ask'] as const;
/** A fence language: what `u.example` takes, and the `lang` of each block in `examples` of a record. */
export const FENCE_LANG = /^[A-Za-z0-9_+.-]+$/;
export const QUESTION_KEYS = ['id', 'scenario', 'question', 'options', 'expect', 'with', 'section'] as const;
/** The file a question about prose reads when it names none. */
export const DEFAULT_SKILL_FILE = 'SKILL.md';

/** The spec has a mistake that the test cannot run with. */
export class UnitSpecError extends Error {
  override name = 'UnitSpecError';
}

const TARGET_HEADING = /^[a-z0-9]+(?:-[a-z0-9]+)*(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)*$/;

/** Splits a `target` value (`SKILL.md` or `SKILL.md#section-slug`) into its normalized file path and optional heading slug. */
export function parseTarget(target: string): { file: string; heading?: string } {
  const hash = target.indexOf('#');
  if (hash < 0) return { file: normalizeSkillPath(target) };
  return { file: normalizeSkillPath(target.slice(0, hash)), heading: target.slice(hash + 1).toLowerCase() };
}

/** Normalizes a `target` value, preserving its `#heading` slug when present. */
export function normalizeTarget(target: string): string {
  const { file, heading } = parseTarget(target);
  return heading === undefined ? file : `${file}#${heading}`;
}

/** A relative `.md` path inside the skill folder, optionally with `#heading-slug` or `#parent/child`. */
export function validTarget(value: unknown): value is string {
  if (typeof value !== 'string' || /[\0\r\n]/.test(value)) return false;
  const hash = value.indexOf('#');
  const filePart = hash < 0 ? value : value.slice(0, hash);
  if (!/\.md$/i.test(filePart) || leavesFolder(filePart)) return false;
  if (hash < 0) return true;
  const headingPart = value.slice(hash + 1);
  return !headingPart.includes('#') && TARGET_HEADING.test(headingPart.toLowerCase());
}

/** The kind of a spec after checking every key. */
export function checkSpec(id: unknown, spec: unknown): UnitKind {
  const fail = (message: string): never => {
    throw new UnitSpecError(`unit ${typeof id === 'string' ? `\`${id}\`` : String(id)}: ${message}`);
  };
  if (typeof id !== 'string' || !UNIT_ID.test(id)) {
    fail(`the id must be kebab-case, lowercase words joined by hyphens, such as \`default-timeout\``);
  }
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) fail('the spec must be an object, such as `{ when: …, do: … }`');
  const s = spec as Record<string, unknown>;
  const extra = Object.keys(s).find((k) => !(SPEC_KEYS as readonly string[]).includes(k));
  if (extra !== undefined) fail(`unknown key \`${extra}\` (allowed: ${SPEC_KEYS.join(', ')})`);

  for (const key of ['when', 'do', 'value', 'decide', 'unknown', 'evenWhen'] as const) {
    const v = s[key];
    if (v === undefined) continue;
    if (typeof v !== 'string' || !v.trim()) fail(`\`${key}\` must be text that is not empty`);
    if (!(s.target && key === 'value') && /\n\s*\n/.test(v as string)) fail(`\`${key}\` has a blank line; a label is one paragraph`);
  }
  if (s.target !== undefined && !validTarget(s.target)) fail('`target` must be a relative .md path inside the skill folder (optionally with `#heading-slug`)');
  if (s.when === undefined && s.target === undefined) fail('`when` is missing: a unit without `target` says when it applies');

  const kinds = (['do', 'value', 'decide', 'paths'] as const).filter((k) => s[k] !== undefined);
  const named = [...new Set(kinds.map((k) => (k === 'paths' ? 'decide' : k)))];
  if (named.length > 1) {
    fail(`\`${named[0]}\` and \`${named[1]}\` are two kinds; a unit is one: \`do\` makes a rule, \`value\` a fact, \`decide\` and \`paths\` a decision`);
  }
  const kind: UnitKind = named[0] === 'do' ? 'rule' : named[0] === 'decide' ? 'decision' : 'fact';

  if (kind === 'decision') {
    const paths = s.paths;
    if (!Array.isArray(paths) || !paths.length) fail('a decision needs `paths`, such as `[{ path: \'cache\', when: \'…\' }]`');
    const seen = new Set<string>();
    for (const p of paths as unknown[]) {
      const { path, when, ...rest } = (p && typeof p === 'object' ? p : {}) as Record<string, unknown>;
      if (typeof path !== 'string' || !UNIT_NAME.test(path)) fail(`each path has a \`path\` in kebab-case, such as \`cache\`; got ${JSON.stringify(path)}`);
      if (typeof when !== 'string' || !when.trim()) fail(`the path \`${path as string}\` needs \`when\`, the condition it is taken on`);
      if (Object.keys(rest).length) fail(`the path \`${path as string}\` has an unknown key \`${Object.keys(rest)[0]}\` (allowed: path, when)`);
      if (seen.has(path as string)) fail(`the path \`${path as string}\` appears twice`);
      seen.add(path as string);
    }
  }
  if (s.unknown !== undefined && kind !== 'fact') fail(`\`unknown\` is for a fact, and this is a ${kind}`);
  if (s.evenWhen !== undefined && kind === 'fact') fail('`evenWhen` is for a rule or a decision, and this is a fact');

  if (s.values !== undefined) {
    if (!s.values || typeof s.values !== 'object' || Array.isArray(s.values)) fail('`values` must be an object of names and values, such as `{ seconds: 10 }`');
    for (const [name, v] of Object.entries(s.values as object)) {
      if (!UNIT_NAME.test(name)) fail(`the value name \`${name}\` must be letters, digits and hyphens, such as \`max-retries\``);
      if (!['string', 'number', 'boolean'].includes(typeof v) || (typeof v === 'number' && !Number.isFinite(v))) {
        fail(`the value \`${name}\` must be text, a finite number or a boolean; got ${JSON.stringify(v) ?? String(v)}`);
      }
      if (typeof v === 'string' && /[\r\n]/.test(v)) fail(`the value \`${name}\` has a line break; a value is one line, since a sentence holds it`);
    }
  }
  if (s.ask !== undefined) checkQuestions(id as string, s.ask);
  return kind;
}

/** The file of a skill that holds its frontmatter and its index. */
export const SKILL_INDEX = 'SKILL.md';

/**
 * The line under the frontmatter of every file a `setup()` declares, before its title: it marks
 * the file as built and says where to change it. A file with target blocks is written by hand and
 * has none. It does not start with `skillunit:`, so no parser of markers reads it as one.
 */
export const BUILT_LINE = "<!-- Built by SkillUnit from the project's tests. Edit the tests, not this file. -->";

export const SETUP_KEYS = ['file', 'title', 'when', 'description', 'frontmatter', 'index'] as const;

/**
 * The spec of `setup(id, spec)`, after checking it: one line for each text, and no number in any,
 * since a file of the skill has no `values`. Throws a `UnitSpecError` that says what to fix.
 */
export function checkSetup(id: unknown, spec: unknown): SetupSpec {
  const fail = (message: string): never => {
    throw new UnitSpecError(`setup ${typeof id === 'string' ? `\`${id}\`` : String(id)}: ${message}`);
  };
  if (typeof id !== 'string' || !UNIT_ID.test(id)) fail('the id must be kebab-case, lowercase words joined by hyphens, such as `retries`');
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) fail('the spec must be an object, such as `{ file, title, when, description }`');
  const s = spec as Record<string, unknown>;
  const extra = Object.keys(s).find((k) => !(SETUP_KEYS as readonly string[]).includes(k));
  if (extra !== undefined) fail(`unknown key \`${extra}\` (allowed: ${SETUP_KEYS.join(', ')})`);
  if (typeof s.file !== 'string' || !s.file.trim() || !/\.md$/i.test(s.file)) fail('`file` must be the path of a Markdown file in the skill folder, such as `features/retries.md`');
  const rawFile = (s.file as string).split('\\').join('/');
  if (leavesFolder(rawFile)) fail(`\`file\` is ${rawFile}, which is outside the skill folder`);
  const file = normalizeSkillPath(rawFile);
  const root = file === SKILL_INDEX;
  const line = (key: string, value: unknown) => {
    if (typeof value !== 'string' || !value.trim()) fail(`\`${key}\` must be text that is not empty`);
    if (/[\r\n]/.test(value as string)) fail(`\`${key}\` is one line`);
    const n = numbersIn(value as string)[0];
    if (n !== undefined) fail(`the number ${n} in \`${key}\`: a file of the skill has no \`values\`, so its text has no number. A sentence that states a value is a unit, whose test builds it from the code`);
    return value as string;
  };
  const out: SetupSpec = { file, title: line('title', s.title), description: line('description', s.description) };
  if (root) {
    if (s.when !== undefined) fail(`\`${SKILL_INDEX}\` is the index, so it has no row in it and no \`when\``);
    if (s.index !== undefined) fail(`\`${SKILL_INDEX}\` is the root index, so it takes no \`index\``);
    const fm = s.frontmatter;
    if (!fm || typeof fm !== 'object' || Array.isArray(fm)) fail(`\`${SKILL_INDEX}\` needs \`frontmatter: { name, description }\`, the name of the skill and when to use it`);
    const { name, description, ...rest } = fm as Record<string, unknown>;
    if (Object.keys(rest).length) fail(`\`frontmatter\` has an unknown key \`${Object.keys(rest)[0]}\` (allowed: name, description)`);
    if (typeof name !== 'string' || !UNIT_ID.test(name)) fail('`frontmatter.name` must be the name of the skill in kebab-case, such as `tinyfetch`');
    out.frontmatter = { name: name as string, description: line('frontmatter.description', description) };
  } else {
    if (s.frontmatter !== undefined) fail(`\`frontmatter\` goes in the \`setup()\` of \`${SKILL_INDEX}\` only`);
    out.when = line('when', s.when);
    if (s.index !== undefined) {
      if (typeof s.index !== 'string' || !s.index.trim() || !/\.md$/i.test(s.index)) fail('`index` must be the path of a Markdown file in the skill folder, such as `references/widgets.md`');
      const rawIndex = (s.index as string).split('\\').join('/');
      if (leavesFolder(rawIndex)) fail(`\`index\` is ${rawIndex}, which is outside the skill folder`);
      const parent = normalizeSkillPath(rawIndex);
      if (parent === file) fail('a file cannot name itself as its `index`');
      out.index = parent;
    }
  }
  return out;
}

/**
 * A number in the text of a unit: digits, with `_` groups and an optional decimal part, not right
 * after a letter, a digit, `_`, `.`, or a letter-hyphen identifier (`route-53`, `utf-8`).
 * Excludes Markdown ordered-list prefixes (`1. `, `2) `), ordinals (`1st`, `2nd`, `3rd`, `4th`),
 * and non-quantity dimension/format tokens (`2D`, `3D`, `3dm`, `4K`) while keeping real numeric
 * values such as `300 ms`, `10_000`, `0.5`, `2x`, `5xx`, `HTTP/2`, `0`, `-1`.
 */
const ORDERED_LIST_PREFIX = /(^|\n)[ \t]*\d+[.)](?=[ \t]+)/g;
const NON_QUANTITY_TOKEN = /(?<![\p{L}\d_.])\d+(?:st|nd|rd|th|[dD]|[kK]|dm)\b/gu;
const NUMBER = /(?<![\p{L}\d_.]|\p{L}-)\d+(?:_\d+)*(?:\.\d+)?/gu;

/** The numbers of `text`, as written, in order. */
export function numbersIn(text: string): string[] {
  const cleaned = text.replace(ORDERED_LIST_PREFIX, '$1 ').replace(NON_QUANTITY_TOKEN, ' ');
  return cleaned.match(NUMBER) ?? [];
}

/** Two numbers are the same when they are equal once `_` is taken out. */
const numeric = (written: string) => Number(written.replaceAll('_', ''));

/** The text of a unit the number rule reads, by its label. */
type NumberedText = Pick<UnitSpec, 'when' | 'do' | 'value' | 'decide' | 'paths' | 'unknown' | 'evenWhen' | 'values'>;

/**
 * Throws a `UnitSpecError` when the text of a unit has a number that none of its `values` is:
 * a value that is that number, or text that has it as a number of its own. For a unit with a
 * body, with the `Value` the body set: a number typed into the sentence is one no test checks.
 */
export function checkNumbers(id: string, spec: NumberedText): void {
  const allowed = new Set<number>();
  for (const v of Object.values(spec.values ?? {})) {
    if (typeof v === 'number') allowed.add(v);
    else if (typeof v === 'string') for (const n of numbersIn(v)) allowed.add(numeric(n));
  }
  const labels: [string, string | undefined][] = [
    ['`When`', spec.when],
    ['`Do`', spec.do],
    ['`Value`', spec.value],
    ['`Decide`', spec.decide],
    ...(spec.paths ?? []).map((p): [string, string] => [`the path \`${p.path}\``, p.when]),
    ['`Unknown`', spec.unknown],
    ['`Even when`', spec.evenWhen],
  ];
  for (const [label, text] of labels) {
    if (typeof text !== 'string') continue;
    const typed = numbersIn(text).find((n) => !allowed.has(numeric(n)));
    if (typed === undefined) continue;
    throw new UnitSpecError(
      `unit \`${id}\`: the number ${typed} in ${label} is none of the unit's \`values\`. Give the value a name in the code, build the sentence from that name, and list it in \`values\``,
    );
  }
}

/**
 * The questions of `ask`, each with its id, after checking them. Throws a `UnitSpecError` that
 * names the question and says what to fix.
 */
export function checkQuestions(unitId: string, ask: unknown): AskedQuestion[] {
  const list = Array.isArray(ask) ? ask : [ask];
  const unitFail = (message: string): never => {
    throw new UnitSpecError(`unit \`${unitId}\`: ${message}`);
  };
  if (!list.length) unitFail('`ask` is an empty list; give a question, or leave `ask` out');
  const seen = new Set<string>();
  return list.map((q: unknown, i: number) => {
    if (!q || typeof q !== 'object' || Array.isArray(q)) {
      unitFail(`\`ask\` takes a question, such as \`{ scenario, question, options, expect }\`, or a list of them; item ${i + 1} is ${JSON.stringify(q) ?? String(q)}`);
    }
    const raw = q as Record<string, unknown>;
    if (raw.id !== undefined && (typeof raw.id !== 'string' || !QUESTION_ID.test(raw.id))) {
      unitFail(`question ${i + 1}: \`id\` must be kebab-case, such as \`retry-delay\`; got ${JSON.stringify(raw.id)}`);
    }
    const id = (raw.id as string | undefined) ?? (i ? `${unitId}.${i + 1}` : unitId);
    const fail = (message: string): never => unitFail(`the question \`${id}\`: ${message}`);
    if (seen.has(id)) fail('two questions of the unit have this id; give one of them another `id`');
    seen.add(id);
    return checkQuestion(id, raw, QUESTION_KEYS, fail);
  });
}

/**
 * The file and the question of `ask(id, spec)`, after checking them. Throws a `UnitSpecError`
 * that says what to fix.
 */
export function checkAsk(id: unknown, spec: unknown): QuestionSource & { question: AskedQuestion } {
  const fail = (message: string): never => {
    throw new UnitSpecError(`ask ${typeof id === 'string' ? `\`${id}\`` : String(id)}: ${message}`);
  };
  if (typeof id !== 'string' || !QUESTION_ID.test(id)) fail('the id must be kebab-case, such as `which-file-for-retries`');
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) fail('the spec must be an object, such as `{ file, scenario, question, options, expect }`');
  const source = spec as Record<string, unknown>;
  const { file, state, label, ...raw } = source;
  if ('state' in source) {
    if (state === undefined) fail('`state` cannot be `undefined`');
    if ('file' in source) fail('`state` and `file` cannot both be given');
    for (const key of ['section', 'with']) if (key in source) fail(`\`${key}\` is for a built file of the skill, not \`state\``);
    if ('label' in source && (typeof label !== 'string' || !label.trim() || /[\r\n]/.test(label))) fail('`label` must be a non-empty single line');
    const question = checkQuestion(id as string, raw, ['state', 'label', 'scenario', 'question', 'options', 'expect'], fail);
    return { question, state, ...(typeof label === 'string' ? { label } : {}) };
  }
  if ('label' in source) fail('`label` is for a question with `state`');
  if (file !== undefined && (typeof file !== 'string' || !file.trim())) fail('`file` must be the path of a built file of the skill, such as `SKILL.md`');
  const skillFile = (file as string | undefined) ?? DEFAULT_SKILL_FILE;
  if (leavesFolder(skillFile)) fail(`\`file\` is ${skillFile}, which is outside the skill folder; it must be a built file of the skill, such as \`SKILL.md\``);
  const question = checkQuestion(id as string, raw, ['file', ...QUESTION_KEYS.filter((k) => k !== 'id')], fail);
  const others = question.with === undefined ? [] : Array.isArray(question.with) ? question.with : [question.with];
  if (others.includes(skillFile)) fail(`\`with\` lists ${skillFile}, the file the question is about; remove it`);
  return { skillFile, question };
}

/** One question, checked, with `id`. `allowed` is the keys it may have, for the message. */
function checkQuestion(id: string, raw: Record<string, unknown>, allowed: readonly string[], fail: (message: string) => never): AskedQuestion {
  const extra = Object.keys(raw).find((k) => !allowed.includes(k));
  if (extra !== undefined) fail(`unknown key \`${extra}\` (allowed: ${allowed.join(', ')})`);

  const scenario = raw.scenario;
  const scenarios = Array.isArray(scenario) ? scenario : [scenario];
  if (!scenarios.length || scenarios.some((x) => typeof x !== 'string' || !x.trim())) fail('`scenario` must be a sentence or a list of sentences');
  if (typeof raw.question !== 'string' || !raw.question.trim()) fail('`question` must be text that is not empty');
  if (typeof raw.expect !== 'string' || !raw.expect.trim()) fail('`expect` must be an option, `none`, or `yes` or `no` when there are no options');

  const out: AskedQuestion = { id, scenario: Array.isArray(scenario) ? [...(scenario as string[])] : (scenario as string), question: raw.question as string, expect: raw.expect as string };
  if (raw.options === undefined) {
    const expect = out.expect.toLowerCase();
    if (expect !== 'yes' && expect !== 'no') fail(`a question without \`options\` is answered yes or no, so \`expect\` must be \`yes\` or \`no\`; got ${JSON.stringify(raw.expect)}`);
    out.expect = expect;
  } else {
    const labels = optionLabels(raw.options, fail);
    if (labels.includes(NONE)) fail('`none` is added to every question with options; remove it from `options`');
    if (new Set(labels).size !== labels.length) fail('`options` lists a label twice');
    if (labels.length < 2) fail('`options` needs at least two options');
    if (out.expect !== NONE && !labels.includes(out.expect)) fail(`\`expect\` is ${JSON.stringify(out.expect)}, which is not an option (use one of: ${[...labels, NONE].join(', ')})`);
    out.options = Array.isArray(raw.options) ? [...(raw.options as string[])] : { ...(raw.options as Record<string, string | null>) };
  }
  if (raw.with !== undefined) {
    const w = raw.with;
    const paths = Array.isArray(w) ? w : [w];
    if (!paths.length || paths.some((p) => typeof p !== 'string' || !p.trim())) fail('`with` must be `all`, a path, or a list of paths inside the skill folder');
    if (new Set(paths).size !== paths.length) fail('`with` lists the same file twice');
    if (Array.isArray(w) && w.includes('all')) fail('`with: all` stands alone, not in a list');
    const away = (paths as string[]).find(leavesFolder);
    if (away !== undefined) fail(`\`with\` lists ${away}, which is outside the skill folder; the model reads only files of the skill`);
    out.with = Array.isArray(w) ? [...(w as string[])] : (w as string);
  }
  if (raw.section !== undefined) {
    const sec = raw.section;
    const headings = Array.isArray(sec) ? sec : [sec];
    if (!headings.length || headings.some((h) => typeof h !== 'string' || !h.trim())) fail('`section` must be a heading of the built file, or a list of headings');
    out.section = Array.isArray(sec) ? [...(sec as string[])] : (sec as string);
  }
  return out;
}

/**
 * Normalizes a relative path inside the skill folder to POSIX `/`, collapsing `.`, `..`, and
 * repeated slashes. Call after `leavesFolder(path)` is false.
 */
export function normalizeSkillPath(path: string): string {
  const parts: string[] = [];
  for (const part of path.split('\\').join('/').split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') parts.pop();
    else parts.push(part);
  }
  return parts.join('/');
}

/**
 * Whether a path from the skill folder leaves it: it is absolute, or its `..` climb above the
 * folder. `features/../SKILL.md` stays in it. With `/` or `\`, as a test on any system writes it.
 */
export function leavesFolder(path: string): boolean {
  const p = path.split('\\').join('/');
  if (p.startsWith('/') || /^[A-Za-z]:/.test(p)) return true;
  let depth = 0;
  for (const part of p.split('/')) {
    if (part === '..') depth--;
    else if (part !== '.' && part !== '') depth++;
    if (depth < 0) return true;
  }
  return false;
}

/** The labels of `options`: the keys of a map, or the items of a list. */
function optionLabels(options: unknown, fail: (message: string) => never): string[] {
  if (Array.isArray(options)) {
    if (options.some((l) => typeof l !== 'string' || !l.trim())) fail('each item of an `options` list is a label');
    return options as string[];
  }
  if (!options || typeof options !== 'object') fail('`options` must be labels and what each means, such as `{ raise: \'…\', off: \'…\' }`, or a list of labels');
  for (const [label, text] of Object.entries(options as object)) {
    if (!label.trim()) fail('an option has an empty label');
    if (text !== null && typeof text !== 'string') fail(`the option \`${label}\` needs text, or \`null\``);
  }
  return Object.keys(options as object);
}
