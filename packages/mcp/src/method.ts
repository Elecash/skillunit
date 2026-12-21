/** How the agent audits: the steps `audit_start` returns and the `audit` prompt gives. */
import { IGNORED_REASON, TOOL_NAMES } from './review.js';

export const METHOD: readonly string[] = [
  `Read each skill file that \`${TOOL_NAMES.start}\` lists, with its reference files; if it lists no skills and lists instruction files (\`CLAUDE.md\`, \`AGENTS.md\`), or the user asked to audit them, read those too.`,
  `Leave out the files git ignores, which \`${TOOL_NAMES.start}\` lists apart: ${IGNORED_REASON}.`,
  'For every claim an agent would act on, find the code that decides it; skip pure style or workflow preferences with no code counterpart.',
  'Report only what the code contradicts, with both citations: the doc lines and the code lines, each with words quoted from them.',
  `Send the findings to \`${TOOL_NAMES.check}\` and correct what it rejects.`,
  'Say what you could not check.',
  `Call \`${TOOL_NAMES.review}\` once, at the end, also when there are no findings.`,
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
