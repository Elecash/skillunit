/**
 * Validation for `unit()` and `setup()` specs. Zero Node imports.
 */
import { leavesFolder, normalizeSkillPath, validTarget } from '../markdown.js';
import { numbersIn, UnitSpecError } from './numbers.js';
import type { SetupSpec, UnitKind } from './types.js';

/** A unit id: kebab-case. */
export const UNIT_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** The name of a path of a decision, or of a value. */
export const UNIT_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/i;

export const SPEC_KEYS = ['target', 'when', 'do', 'value', 'decide', 'paths', 'unknown', 'evenWhen', 'values'] as const;
/** A fence language: what `u.example` takes, and the `lang` of each block in `examples` of a record. */
export const FENCE_LANG = /^[A-Za-z0-9_+.-]+$/;

/** The file of a skill that holds its frontmatter and its index. */
export const SKILL_INDEX = 'SKILL.md';

export const SETUP_KEYS = ['file', 'title', 'when', 'description', 'frontmatter', 'index'] as const;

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
  if ('ask' in s) {
    fail('`ask` was removed in SkillUnit 1.0 (decision-model questions are no longer part of `skillunit`). Remove `ask` from the unit spec, or use independent evals for LLM testing.');
  }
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
  return kind;
}

/**
 * Validates `setup(id, spec)`: one line for each text, and no number in any.
 * Throws a `UnitSpecError` with actionable guidance.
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
    if (s.when !== undefined) out.when = line('when', s.when);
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
