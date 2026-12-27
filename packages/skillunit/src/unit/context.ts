/**
 * Narrowed `UnitContext` interfaces and runtime builder for `unit()` test bodies.
 * Separates generated `setup()` units, marker targets, and `#heading` targets at both
 * compile time (TypeScript overloads) and runtime (JavaScript validation).
 */
import type { SectionView } from '../units/sections.js';
import { checkNumbers, UnitSpecError } from './numbers.js';
import {
  type SectionSyncOp,
  type SyncMatchOptions,
  type SyncRegionOptions,
  type SyncTableSpec,
  type UnitExample,
  type UnitExampleOptions,
  type UnitKind,
  type UnitList,
  type UnitListOptions,
  type UnitSpec,
  type UnitTable,
  type UnitTableSpec,
} from './types.js';
import { FENCE_LANG } from './validate.js';

/** Context available inside units belonging to a whole-file `setup()` declaration. */
export interface GeneratedUnitContext {
  /** Sets the `Value` of a fact from code. Accepts a string, finite number, or boolean. */
  value(text: string | number | boolean): void;
  /** Adds a fenced code block produced by the test. Pass an optional title (or `{ title }`) to label it. */
  example(lang: string, text: string, titleOrOptions?: string | UnitExampleOptions): void;
  /** Adds a GFM Markdown table produced by the test. */
  table(spec: UnitTableSpec): void;
  /** Adds a Markdown list produced by the test. */
  list(items: readonly (string | number)[], options?: UnitListOptions): void;
}

/** Context available inside units targeting a marker (`<!-- su:id -->` or `<!-- su:start id -->`). */
export interface TargetMarkerUnitContext extends GeneratedUnitContext {
  /** Writes a multi-paragraph Markdown fragment into a block marker, preserving line breaks. */
  markdown(text: string): void;
}

/** Context available inside units targeting a `#heading` section (`file.md#section-slug`). */
export interface TargetHeadingUnitContext extends TargetMarkerUnitContext {
  /** Read-only view of the targeted `#heading` Markdown section (`text`, `codes()`, `urls()`, `codeBlocks()`, `table()`, `listItems()`). */
  readonly section: SectionView;
  /** Checks and auto-updates (`--write` / `-u`) the `index`-th fenced code block matching `lang` (use `""` for untagged fences). */
  syncCodeBlock(lang: string, code: string, index?: number): void;
  /** Checks and auto-updates (`--write` / `-u`) a fenced code block directly from this test's executable `#region skill:<id>` block. */
  syncRegion(optionsOrIndex?: number | SyncRegionOptions): void;
  /** Checks and auto-updates (`--write` / `-u`) a full table or a keyed column (preserving sibling columns verbatim). */
  syncTable(spec: SyncTableSpec): void;
  /** Checks and auto-updates (`--write` / `-u`) the `index`-th Markdown list, preserving existing bullet or numbering style. */
  syncList(items: readonly (string | number)[], index?: number): void;
  /** Checks and auto-updates (`--write` / `-u`) an inline pattern match inside the section without HTML comments. */
  syncMatch(pattern: RegExp | string, replacement: string | number, options?: SyncMatchOptions): void;
}

/** Full context type (used when a dynamic `UnitSpec` cannot be narrowed at compile time). */
export type UnitContext = TargetHeadingUnitContext;

export interface ContextState {
  value: string | undefined;
  scalar: boolean;
  verified: boolean;
  declared: boolean;
  syncOps: SectionSyncOp[];
  examples: UnitExample[];
  tables: UnitTable[];
  lists: UnitList[];
  setSection(section: SectionView): void;
  setSectionError(error: unknown): void;
  finalize(hasAssertions: boolean, assertionsCounted: boolean): void;
}

export function createUnitContext(params: {
  id: string;
  spec: UnitSpec;
  kind: UnitKind | undefined;
  hasProblem: boolean;
  hasBody: boolean;
  targetSpec: string | undefined;
  targetHeading: string | undefined;
}): { u: UnitContext; state: ContextState } {
  const { id, spec, kind, hasProblem, hasBody, targetSpec, targetHeading } = params;
  let value = hasProblem ? undefined : spec.value;
  let scalar = false;
  let verified = false;
  let sectionRead = false;
  let loadedSection: SectionView | undefined;
  let sectionLoadError: unknown;
  const syncOps: SectionSyncOp[] = [];
  const examples: UnitExample[] = [];
  const tables: UnitTable[] = [];
  const lists: UnitList[] = [];
  let declared = !hasBody;
  let built = false;

  const ensureHeadingTarget = (method: string) => {
    if (!targetSpec || targetHeading === undefined) {
      throw new UnitSpecError(`unit \`${id}\`: \`${method}\` requires a heading target such as \`target: "SKILL.md#section-slug"\``);
    }
    if (kind !== 'fact') throw new Error(`unit \`${id}\`: \`${method}\` is for a target fact, and this is a ${kind}`);
    if (value !== undefined || examples.length || tables.length || lists.length) {
      throw new UnitSpecError(
        `unit \`${id}\`: cannot combine \`${method}()\` with whole-section generation (\`u.value()\`, \`u.markdown()\`, \`u.table()\`, \`u.list()\`, or \`u.example()\`)`,
      );
    }
  };

  const u: UnitContext = {
    value(val) {
      if (kind !== 'fact') throw new Error(`unit \`${id}\`: \`u.value\` sets the Value of a fact, and this is a ${kind}`);
      if (syncOps.length) {
        throw new UnitSpecError(`unit \`${id}\`: cannot combine \`u.value()\` / \`u.markdown()\` with \`u.syncCodeBlock()\`, \`u.syncRegion()\`, \`u.syncTable()\`, \`u.syncList()\`, or \`u.syncMatch()\``);
      }
      if (typeof val === 'number') {
        if (!Number.isFinite(val)) throw new Error(`unit \`${id}\`: \`u.value\` takes a finite number; got ${String(val)}`);
        value = String(val);
        scalar = true;
        built = true;
        return;
      }
      if (typeof val === 'boolean') {
        value = String(val);
        scalar = true;
        built = true;
        return;
      }
      if (typeof val !== 'string' || !val.trim()) throw new Error(`unit \`${id}\`: \`u.value\` takes text that is not empty`);
      if (!spec.target && /\n\s*\n/.test(val)) {
        throw new UnitSpecError(`unit \`${id}\`: \`u.value\` has a blank line; use \`u.list()\`, \`u.table()\`, or \`u.example()\` for additional blocks`);
      }
      value = val;
      scalar = false;
      built = true;
    },

    markdown(text) {
      if (!spec.target) throw new UnitSpecError('`u.markdown` requires `target`');
      if (typeof text !== 'string' || !text.trim()) throw new Error(`unit \`${id}\`: \`u.markdown\` takes text that is not empty`);
      u.value(text);
    },

    example(lang, text, titleOrOptions) {
      if (syncOps.length) {
        throw new UnitSpecError(`unit \`${id}\`: cannot combine \`u.example()\` with \`u.syncCodeBlock()\`, \`u.syncRegion()\`, \`u.syncTable()\`, \`u.syncList()\`, or \`u.syncMatch()\``);
      }
      if (kind === 'decision') {
        throw new Error(`unit \`${id}\`: a decision shows its examples in its paths, from the regions \`skill:${id}.<path>\`; \`u.example\` is for a rule or a fact`);
      }
      if (typeof lang !== 'string' || !FENCE_LANG.test(lang)) {
        throw new Error(`unit \`${id}\`: \`u.example\` takes a fence language first, such as \`text\` or \`json\`; got ${JSON.stringify(lang)}`);
      }
      if (typeof text !== 'string') throw new Error(`unit \`${id}\`: \`u.example\` takes the block's text as a string`);
      let title: string | undefined;
      if (titleOrOptions !== undefined) {
        const rawTitle =
          typeof titleOrOptions === 'string'
            ? titleOrOptions
            : titleOrOptions && typeof titleOrOptions === 'object' && !Array.isArray(titleOrOptions)
              ? titleOrOptions.title
              : null;
        if (rawTitle === null) {
          throw new UnitSpecError(`unit \`${id}\`: \`u.example\` title must be a non-empty single-line string or \`{ title }\``);
        }
        if (rawTitle !== undefined) {
          if (typeof rawTitle !== 'string' || !rawTitle.trim() || /[\r\n]/.test(rawTitle)) {
            throw new UnitSpecError(`unit \`${id}\`: \`u.example\` title must be a non-empty single-line string`);
          }
          title = rawTitle.trim();
        }
      }
      examples.push(title !== undefined ? { lang, text, title } : { lang, text });
    },

    table(tableSpec) {
      if (syncOps.length) {
        throw new UnitSpecError(`unit \`${id}\`: cannot combine \`u.table()\` with \`u.syncCodeBlock()\`, \`u.syncRegion()\`, \`u.syncTable()\`, \`u.syncList()\`, or \`u.syncMatch()\``);
      }
      if (kind === 'decision') throw new UnitSpecError(`unit \`${id}\`: \`u.table()\` is for a fact or a rule, not a decision`);
      if (!tableSpec || typeof tableSpec !== 'object' || Array.isArray(tableSpec)) {
        throw new UnitSpecError(`unit \`${id}\`: \`u.table\` takes \`{ headers, rows, title? }\``);
      }
      if (!Array.isArray(tableSpec.headers) || !tableSpec.headers.length || tableSpec.headers.some((h) => typeof h !== 'string' || !h.trim() || /[\r\n]/.test(h))) {
        throw new UnitSpecError(`unit \`${id}\`: \`u.table\` \`headers\` must be a non-empty array of single-line strings`);
      }
      if (!Array.isArray(tableSpec.rows)) {
        throw new UnitSpecError(`unit \`${id}\`: \`u.table\` \`rows\` must be an array of rows`);
      }
      let title: string | undefined;
      if (tableSpec.title !== undefined) {
        if (typeof tableSpec.title !== 'string' || !tableSpec.title.trim() || /[\r\n]/.test(tableSpec.title)) {
          throw new UnitSpecError(`unit \`${id}\`: \`u.table\` \`title\` must be a non-empty single-line string`);
        }
        title = tableSpec.title.trim();
      }
      const headers = tableSpec.headers.map((h) => h.trim());
      const rows: string[][] = [];
      for (const row of tableSpec.rows) {
        if (!Array.isArray(row) || row.length !== headers.length) {
          throw new UnitSpecError(`unit \`${id}\`: every row in \`u.table\` must have ${headers.length} cells to match \`headers\``);
        }
        const cells: string[] = [];
        for (const cell of row) {
          if (typeof cell === 'number') {
            if (!Number.isFinite(cell)) throw new UnitSpecError(`unit \`${id}\`: table cell must be a single-line string or finite number`);
            cells.push(String(cell));
          } else if (typeof cell === 'string' && !/[\r\n]/.test(cell)) {
            cells.push(cell.trim());
          } else {
            throw new UnitSpecError(`unit \`${id}\`: table cell must be a single-line string or finite number`);
          }
        }
        rows.push(cells);
      }
      tables.push(title !== undefined ? { headers, rows, title } : { headers, rows });
      built = true;
    },

    list(listItems, opts) {
      if (syncOps.length) {
        throw new UnitSpecError(`unit \`${id}\`: cannot combine \`u.list()\` with \`u.syncCodeBlock()\`, \`u.syncRegion()\`, \`u.syncTable()\`, \`u.syncList()\`, or \`u.syncMatch()\``);
      }
      if (kind === 'decision') throw new UnitSpecError(`unit \`${id}\`: \`u.list()\` is for a fact or a rule, not a decision`);
      if (!Array.isArray(listItems) || !listItems.length) {
        throw new UnitSpecError(`unit \`${id}\`: \`u.list\` takes a non-empty array of single-line strings or numbers`);
      }
      if (opts !== undefined && (typeof opts !== 'object' || opts === null || Array.isArray(opts))) {
        throw new UnitSpecError(`unit \`${id}\`: \`u.list\` options must be an object \`{ ordered?, title? }\``);
      }
      let title: string | undefined;
      if (opts?.title !== undefined) {
        if (typeof opts.title !== 'string' || !opts.title.trim() || /[\r\n]/.test(opts.title)) {
          throw new UnitSpecError(`unit \`${id}\`: \`u.list\` \`title\` must be a non-empty single-line string`);
        }
        title = opts.title.trim();
      }
      const parsed: string[] = [];
      for (const entry of listItems) {
        if (typeof entry === 'number') {
          if (!Number.isFinite(entry)) throw new UnitSpecError(`unit \`${id}\`: each item of \`u.list\` must be a non-empty single-line string or finite number`);
          parsed.push(String(entry));
        } else if (typeof entry === 'string' && entry.trim() && !/[\r\n]/.test(entry)) {
          parsed.push(entry.trim());
        } else {
          throw new UnitSpecError(`unit \`${id}\`: each item of \`u.list\` must be a non-empty single-line string or finite number`);
        }
      }
      lists.push({
        items: parsed,
        ...(opts?.ordered ? { ordered: true as const } : {}),
        ...(title !== undefined ? { title } : {}),
      });
      built = true;
    },

    syncCodeBlock(lang, code, index = 0) {
      ensureHeadingTarget('u.syncCodeBlock');
      if (typeof lang !== 'string' || (lang !== '' && !FENCE_LANG.test(lang))) {
        throw new UnitSpecError(`unit \`${id}\`: \`u.syncCodeBlock\` takes a fence language (or \`""\` for untagged blocks); got ${JSON.stringify(lang)}`);
      }
      if (typeof code !== 'string') {
        throw new UnitSpecError(`unit \`${id}\`: \`u.syncCodeBlock\` takes the code block text as a string`);
      }
      if (!Number.isInteger(index) || index < 0) {
        throw new UnitSpecError(`unit \`${id}\`: \`u.syncCodeBlock\` index must be a non-negative integer; got ${String(index)}`);
      }
      const normalized = code.replace(/\r\n/g, '\n').replace(/\n$/, '');
      syncOps.push({ kind: 'code-block', lang: lang.toLowerCase(), code: normalized, index });
      built = true;
    },

    syncTable(tableSpec) {
      ensureHeadingTarget('u.syncTable');
      if (!tableSpec || typeof tableSpec !== 'object') {
        throw new UnitSpecError(`unit \`${id}\`: \`u.syncTable\` takes a table spec object`);
      }
      const index = tableSpec.index ?? 0;
      if (!Number.isInteger(index) || index < 0) {
        throw new UnitSpecError(`unit \`${id}\`: \`u.syncTable\` index must be a non-negative integer; got ${String(index)}`);
      }
      if ('headers' in tableSpec) {
        if (!Array.isArray(tableSpec.headers) || !tableSpec.headers.length || tableSpec.headers.some((h) => typeof h !== 'string' || !h.trim() || /[\r\n]/.test(h))) {
          throw new UnitSpecError(`unit \`${id}\`: \`u.syncTable\` \`headers\` must be a non-empty array of single-line strings`);
        }
        if (!Array.isArray(tableSpec.rows)) {
          throw new UnitSpecError(`unit \`${id}\`: \`u.syncTable\` \`rows\` must be an array of rows`);
        }
        const headers = tableSpec.headers.map((h) => h.trim());
        const rows: string[][] = [];
        for (const row of tableSpec.rows) {
          if (!Array.isArray(row) || row.length !== headers.length) {
            throw new UnitSpecError(`unit \`${id}\`: every row in \`u.syncTable\` must have ${headers.length} cells to match \`headers\``);
          }
          const cells: string[] = [];
          for (const cell of row) {
            if (typeof cell === 'number') {
              if (!Number.isFinite(cell)) throw new UnitSpecError(`unit \`${id}\`: table cell must be a single-line string or finite number`);
              cells.push(String(cell));
            } else if (typeof cell === 'string' && !/[\r\n]/.test(cell)) {
              cells.push(cell.trim());
            } else {
              throw new UnitSpecError(`unit \`${id}\`: table cell must be a single-line string or finite number`);
            }
          }
          rows.push(cells);
        }
        syncOps.push({ kind: 'table', headers, rows, index });
        built = true;
        return;
      }
      if ('keyColumn' in tableSpec && 'column' in tableSpec && 'values' in tableSpec) {
        const validCol = (c: unknown): c is string | number =>
          (typeof c === 'string' && c.trim().length > 0 && !/[\r\n]/.test(c)) || (typeof c === 'number' && Number.isInteger(c) && c >= 0);
        if (!validCol(tableSpec.keyColumn)) throw new UnitSpecError(`unit \`${id}\`: \`u.syncTable\` \`keyColumn\` must be a header name or non-negative integer`);
        if (!validCol(tableSpec.column)) throw new UnitSpecError(`unit \`${id}\`: \`u.syncTable\` \`column\` must be a header name or non-negative integer`);
        if (!tableSpec.values || typeof tableSpec.values !== 'object' || Array.isArray(tableSpec.values) || !Object.keys(tableSpec.values).length) {
          throw new UnitSpecError(`unit \`${id}\`: \`u.syncTable\` \`values\` must be a non-empty key-to-cell map`);
        }
        const values: Record<string, string> = {};
        for (const [k, v] of Object.entries(tableSpec.values)) {
          if (!k.trim() || /[\r\n]/.test(k)) throw new UnitSpecError(`unit \`${id}\`: \`u.syncTable\` key must be a non-empty single-line string`);
          if (typeof v === 'number') {
            if (!Number.isFinite(v)) throw new UnitSpecError(`unit \`${id}\`: \`u.syncTable\` value for "${k}" must be a single-line string or finite number`);
            values[k.trim()] = String(v);
          } else if (typeof v === 'string' && !/[\r\n]/.test(v)) {
            values[k.trim()] = v.trim();
          } else {
            throw new UnitSpecError(`unit \`${id}\`: \`u.syncTable\` value for "${k}" must be a single-line string or finite number`);
          }
        }
        syncOps.push({ kind: 'table-column', keyColumn: tableSpec.keyColumn, column: tableSpec.column, values, index });
        built = true;
        return;
      }
      throw new UnitSpecError(`unit \`${id}\`: \`u.syncTable\` requires either \`{ headers, rows }\` or \`{ keyColumn, column, values }\``);
    },

    syncList(list, index = 0) {
      ensureHeadingTarget('u.syncList');
      if (!Array.isArray(list) || !list.length) {
        throw new UnitSpecError(`unit \`${id}\`: \`u.syncList\` takes a non-empty array of single-line strings or numbers`);
      }
      if (!Number.isInteger(index) || index < 0) {
        throw new UnitSpecError(`unit \`${id}\`: \`u.syncList\` index must be a non-negative integer; got ${String(index)}`);
      }
      const parsed: string[] = [];
      for (const entry of list) {
        if (typeof entry === 'number') {
          if (!Number.isFinite(entry)) throw new UnitSpecError(`unit \`${id}\`: each item of \`u.syncList\` must be a non-empty single-line string or finite number`);
          parsed.push(String(entry));
        } else if (typeof entry === 'string' && entry.trim() && !/[\r\n]/.test(entry)) {
          parsed.push(entry.trim());
        } else {
          throw new UnitSpecError(`unit \`${id}\`: each item of \`u.syncList\` must be a non-empty single-line string or finite number`);
        }
      }
      syncOps.push({ kind: 'list', items: parsed, index });
      built = true;
    },

    syncRegion(optionsOrIndex?: number | SyncRegionOptions) {
      ensureHeadingTarget('u.syncRegion');
      const opts: SyncRegionOptions = typeof optionsOrIndex === 'number' ? { index: optionsOrIndex } : optionsOrIndex ?? {};
      if (typeof opts !== 'object' || opts === null || Array.isArray(opts)) {
        throw new UnitSpecError(`unit \`${id}\`: \`u.syncRegion\` takes an index or options object \`{ region?, lang?, index? }\``);
      }
      const index = opts.index ?? 0;
      if (!Number.isInteger(index) || index < 0) {
        throw new UnitSpecError(`unit \`${id}\`: \`u.syncRegion\` index must be a non-negative integer; got ${String(index)}`);
      }
      let regionId = id;
      if (opts.region !== undefined) {
        if (typeof opts.region !== 'string' || !/^[A-Za-z0-9_-]+$/.test(opts.region)) {
          throw new UnitSpecError(`unit \`${id}\`: \`u.syncRegion\` \`region\` suffix must be letters, digits, \`-\` or \`_\`; got ${JSON.stringify(opts.region)}`);
        }
        regionId = `${id}.${opts.region}`;
      }
      let lang: string | undefined;
      if (opts.lang !== undefined) {
        if (typeof opts.lang !== 'string' || (opts.lang !== '' && !FENCE_LANG.test(opts.lang))) {
          throw new UnitSpecError(`unit \`${id}\`: \`u.syncRegion\` \`lang\` must be a fence language such as \`ts\` or \`""\`; got ${JSON.stringify(opts.lang)}`);
        }
        lang = opts.lang.toLowerCase();
      }
      syncOps.push({ kind: 'region', region: regionId, ...(lang !== undefined ? { lang } : {}), index });
      built = true;
    },

    syncMatch(pattern, replacement, matchOpts) {
      ensureHeadingTarget('u.syncMatch');
      let source: string;
      let flags = '';
      if (typeof pattern === 'string') {
        if (!pattern || /[\r\n]/.test(pattern)) {
          throw new UnitSpecError(`unit \`${id}\`: \`u.syncMatch\` string pattern must be non-empty and single-line`);
        }
        source = pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      } else if (pattern instanceof RegExp) {
        source = pattern.source;
        flags = pattern.flags.replace(/[gymds]/g, '');
      } else {
        throw new UnitSpecError(`unit \`${id}\`: \`u.syncMatch\` pattern must be a RegExp or non-empty string`);
      }
      let text: string;
      if (typeof replacement === 'number') {
        if (!Number.isFinite(replacement)) {
          throw new UnitSpecError(`unit \`${id}\`: \`u.syncMatch\` replacement must be a single-line string or finite number`);
        }
        text = String(replacement);
      } else if (typeof replacement === 'string' && !/[\r\n]/.test(replacement)) {
        text = replacement;
      } else {
        throw new UnitSpecError(`unit \`${id}\`: \`u.syncMatch\` replacement must be a single-line string or finite number`);
      }
      if (matchOpts !== undefined && (typeof matchOpts !== 'object' || matchOpts === null || Array.isArray(matchOpts))) {
        throw new UnitSpecError(`unit \`${id}\`: \`u.syncMatch\` options must be an object such as \`{ all: true }\``);
      }
      syncOps.push({
        kind: 'match',
        pattern: source,
        ...(flags ? { flags } : {}),
        replacement: text,
        ...(matchOpts?.all ? { all: true } : {}),
      });
      built = true;
    },

    get section(): SectionView {
      if (!targetSpec || targetHeading === undefined) {
        throw new UnitSpecError(`unit \`${id}\`: \`u.section\` requires a heading target such as \`target: "SKILL.md#section-slug"\``);
      }
      if (sectionLoadError !== undefined) throw sectionLoadError;
      if (!loadedSection) {
        throw new Error(`unit \`${id}\`: section \`${targetSpec}\` was not loaded`);
      }
      sectionRead = true;
      return loadedSection;
    },
  };

  const state: ContextState = {
    get value() {
      return value;
    },
    get scalar() {
      return scalar;
    },
    get verified() {
      return verified;
    },
    get declared() {
      return declared;
    },
    syncOps,
    examples,
    tables,
    lists,
    setSection(section) {
      loadedSection = section;
    },
    setSectionError(error) {
      sectionLoadError = error;
    },
    finalize(hasAssertions, assertionsCounted) {
      if (spec.target && kind === 'fact' && value === undefined && !syncOps.length && !examples.length && !tables.length && !lists.length) {
        if (targetHeading === undefined) {
          throw new Error(
            `unit \`${id}\`: marker target \`${targetSpec}\` must generate output with \`u.value()\`, \`u.markdown()\`, \`u.table()\`, \`u.list()\` or \`u.example()\`; to verify prose without HTML comments, target a heading like \`${targetSpec}#section-slug\` and read \`u.section\``,
          );
        }
        if (!sectionRead) {
          throw new Error(
            `unit \`${id}\`: target \`${targetSpec}\` was neither verified with \`u.section\` nor synced/generated with \`u.syncCodeBlock()\` / \`u.syncRegion()\` / \`u.syncTable()\` / \`u.syncList()\` / \`u.syncMatch()\` / \`u.markdown()\` / \`u.table()\` / \`u.list()\`. Read \`u.section\` to verify the Markdown, or sync/generate structured elements`,
          );
        }
        if (!hasAssertions) {
          throw new Error(
            `unit \`${id}\`: the body read \`u.section\` but made no assertion. Assert what the section must match, or sync/generate it`,
          );
        }
        verified = true;
        return;
      }
      if (kind === 'fact' && value === undefined && !syncOps.length && !tables.length && !lists.length && !(spec.target && examples.length)) {
        throw new Error(`unit \`${id}\`: the fact has no Value; give \`value\` in its spec or call \`u.value(text)\`, \`u.list()\`, or \`u.table()\` in its body`);
      }
      if (!scalar && !syncOps.length) {
        checkNumbers(id, { ...spec, value });
      } else if (scalar) {
        checkNumbers(id, { ...spec, value: undefined });
      }
      if (!built && assertionsCounted && !hasAssertions) {
        if (!examples.length) {
          throw new Error(
            `unit \`${id}\`: the body made no assertion, so no test proves this unit. Assert in the body what the unit says, or declare it with no body: \`unit(id, spec)\` is a unit no test proves`,
          );
        }
        declared = true;
      }
    },
  };

  return { u, state };
}
