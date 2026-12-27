/**
 * Core SkillUnit 1.0 JSON record contract types (version 3).
 * Zero Node imports so browser runners (Cypress) can bundle `skillunit/unit` cleanly.
 */

/** Bumped when a field changes meaning or disappears. Deterministic v2 records without `ask` remain readable. */
export const UNIT_CONTRACT = 3;

export type UnitKind = 'rule' | 'decision' | 'fact';

/** A path of a decision: `- **<path>** — <when>`. Its example is the region `skill:<id>.<path>`. */
export interface UnitPath {
  path: string;
  when: string;
}

export type UnitScalar = string | number | boolean;

export interface UnitContent {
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
}

/** Spec targeting a `#heading` section (`file.md#section-slug` or `#parent/child`). */
export type HeadingTargetSpec = UnitContent & {
  target: `${string}#${string}`;
  when?: string;
};

/** Spec targeting a file marker (`<!-- su:id -->` or `<!-- su:start id -->`). */
export type MarkerTargetSpec = UnitContent & {
  target: string;
  when?: string;
};

/** Spec belonging to a whole-file `setup()` declaration. */
export type GeneratedUnitSpec = UnitContent & {
  target?: never;
  when: string;
};

/** What a test declares about its unit. The kind follows from the keys: `do`, `value` or `decide`. */
export type UnitSpec = GeneratedUnitSpec | MarkerTargetSpec;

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

/** Where a generated unit goes: the file of the skill, by the id of its `setup()`, and its place there. */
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
  when?: string;
  do?: string;
  value?: string;
  decide?: string;
  paths?: UnitPath[];
  unknown?: string;
  evenWhen?: string;
  values?: Record<string, UnitScalar>;
  /** The blocks of `u.example`, in the order of the calls: a command, a config, an output. A unit with no body has none. */
  examples: UnitExample[];
  /** Markdown tables produced by `u.table()`. */
  tables?: UnitTable[];
  /** Markdown lists produced by `u.list()`. */
  lists?: UnitList[];
}

export interface FailedUnit extends RecordBase, Placed {
  target?: string;
  status: 'failed';
  /** Set when the record is of a file declared with `setup()`. */
  kind?: 'file';
  /** The message of what the body or the spec threw. */
  error: string;
}

/** What `setup(id, spec)` takes: a file of the skill, its heading, its row in the index and its line. */
export interface SetupSpec {
  /** The path of the file in the skill folder, such as `features/retries.md`. */
  file: string;
  /** Its heading: `# <title>`. */
  title: string;
  /** Its row in the index of `SKILL.md` (or `index`): the task that sends the agent to it. `SKILL.md` has none; standalone reference files in hybrid projects may omit it. */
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

export type UnitRecord = PassedUnit | FailedUnit | PassedFile;
