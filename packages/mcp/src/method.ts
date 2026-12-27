/** How the agent audits: the steps `audit_start` returns and the `audit` prompt gives. */
import { IGNORED_REASON, TOOL_NAMES } from './review.js';

export const METHOD: readonly string[] = [
  `Read the files the user asked to audit, including their references. If \`${TOOL_NAMES.start}\` returned a \`selection\`, audit only \`selection.files\`. Otherwise, read the skills that \`${TOOL_NAMES.start}\` lists with their references, or the instruction files (\`CLAUDE.md\`, \`AGENTS.md\`) and their references when there are no skills.`,
  `Leave out the files git ignores, which \`${TOOL_NAMES.start}\` lists apart: ${IGNORED_REASON}.`,
  'For every claim an agent would act on, find the code that decides it; skip pure style or workflow preferences with no code counterpart.',
  'Cite and quote the doc lines for every finding, and set `severity` (`blocking` when following the doc fails or produces wrong behavior, `degraded` when it partially works or wastes turns, `harmless` when code moved or wording drifted with unchanged behavior). For a `contradiction`, also cite and quote the code that contradicts them. Use `needs_runtime` when only running the code can settle a claim.',
  `If you have findings, send them to \`${TOOL_NAMES.check}\` (passing \`auditedFiles\` and \`exactScope: true\` when \`${TOOL_NAMES.start}\` returned a \`selection\`) and correct what it rejects.`,
  'Say what you could not check.',
  `Call \`${TOOL_NAMES.review}\` once, at the end, also when there are no findings, passing the audited paths in \`auditedFiles\` (with \`exactScope: true\` when \`${TOOL_NAMES.start}\` returned a \`selection\`).`,
  'Give progress in the chat.',
];

export const methodText = (): string => METHOD.map((step, i) => `${i + 1}. ${step}`).join('\n');

/** The static scan's rules whose findings `audit_start` returns as hints. */
export const HINT_RULES = [
  'import/missing-export',
  'import/invalid-subpath',
  'mcp/catalog-omission',
  'mcp/enum-omission',
] as const;
