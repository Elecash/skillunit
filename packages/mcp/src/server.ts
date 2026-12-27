import { homedir } from 'node:os';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  RESOURCE_MIME_TYPE,
  registerAppResource,
  registerAppTool,
} from '@modelcontextprotocol/ext-apps/server';
import * as z from 'zod';
import { buildReview, overlappingFixes } from './build-review.js';
import { checkFindings, discoverSkillFiles, findingJsonSchema, resolveAuditedEntries, type CheckOutcome, type Rejection } from './findings.js';
import { methodText } from './method.js';
import { loadAuditAppHtml, renderReviewMarkdown } from './render.js';
import { IGNORED_REASON, LIMITS, PROMPT_NAME, TOOL_NAMES, fence } from './review.js';
import { HOST_ROOTS_METHOD, HOST_ROOTS_TIMEOUT_MS, ROOT_SOURCES, resolveCheckout, type RootsContext } from './roots.js';
import { HINTS_NOTE, startAudit } from './start.js';
import { AUDIT_APP_RESOURCE_URI, MCP_SERVER_NAME, MCP_SERVER_VERSION } from './types.js';

export interface CreateAuditMcpServerOptions {
  /** Folders the user named, with `--root` or `SKILLUNIT_MCP_ROOTS`. Empty: the agent's `root`, else the host's roots, else the working directory. */
  allowedRoots?: string[];
  /** The folder the server started in. Default: `process.cwd()`. */
  cwd?: string;
  /** The user's home folder, never read on its own. Default: `os.homedir()`. */
  home?: string;
}

const INSTRUCTIONS = [
  `Audits agent skills (\`SKILL.md\`) and instruction files (\`CLAUDE.md\`, \`AGENTS.md\`) against the code of a local checkout. Start with ${TOOL_NAMES.start}, which returns the method; check findings with ${TOOL_NAMES.check}; show them once with ${TOOL_NAMES.review}.`,
  'Pass `root`, the absolute path of the repository you are working in, to every tool.',
  'The server reads the checkout as data: it never runs, imports, installs in or writes to it, and keeps nothing between calls.',
].join(' ');

const errorResult = (message: string) => ({
  isError: true as const,
  content: [{ type: 'text' as const, text: `Error: ${message}` }],
});

/** What the agent is told of `root`, in the three tools and the prompt. */
export const ROOT_DESCRIPTION = 'The absolute path of the repository you are working in.';

const rootSchema = z.string().optional().describe(ROOT_DESCRIPTION);

type Extra = { signal: AbortSignal };

/**
 * The answer to `roots/list`, read leniently: the SDK's `listRoots()` rejects the whole list when
 * one URI is not `file://`, and the rule ignores such a URI and keeps the others.
 */
const HOST_ROOTS_RESULT = z.object({ roots: z.array(z.looseObject({ uri: z.string() })) }).loose();

function rejectionsText(outcome: CheckOutcome): string[] {
  return outcome.results
    .filter((r): r is Rejection => !r.ok)
    .flatMap((r) => [
      `- #${r.index}${r.id ? ` \`${r.id}\`` : ''} rejected, field \`${r.field}\`: ${r.error}`,
      ...(r.current ? [`  Now at ${r.current.path}:${r.current.start}-${r.current.end} (${r.current.totalLines} lines in the file):`, fence(r.current.text)] : []),
    ]);
}

export function createAuditMcpServer(options: CreateAuditMcpServerOptions): { server: McpServer } {
  const server = new McpServer({ name: MCP_SERVER_NAME, version: MCP_SERVER_VERSION }, { instructions: INSTRUCTIONS });
  /** Every tool goes through here: the rule of `roots.ts`, asked again on each call. */
  const checkout = (root: string | undefined, extra: Extra) => {
    const context: RootsContext = {
      userRoots: options.allowedRoots ?? [],
      hostRoots: server.server.getClientCapabilities()?.roots
        ? async () =>
            (await server.server.request({ method: HOST_ROOTS_METHOD }, HOST_ROOTS_RESULT, { timeout: HOST_ROOTS_TIMEOUT_MS, signal: extra.signal })).roots.map((r) => r.uri)
        : null,
      cwd: options.cwd ?? process.cwd(),
      home: options.home ?? homedir(),
    };
    return resolveCheckout(root, context);
  };
  const item = z.unknown().meta(findingJsonSchema());

  registerAppResource(
    server,
    'SkillUnit Audit review',
    AUDIT_APP_RESOURCE_URI,
    {
      description: `Shows the result of ${TOOL_NAMES.review}: accept or skip each finding, then leave the skill unchanged, fix it, or fix and protect it.`,
      mimeType: RESOURCE_MIME_TYPE,
      _meta: { ui: { csp: {}, prefersBorder: true } },
    },
    async () => ({
      contents: [
        {
          uri: AUDIT_APP_RESOURCE_URI,
          mimeType: RESOURCE_MIME_TYPE,
          text: loadAuditAppHtml(),
          _meta: { ui: { csp: {}, prefersBorder: true } },
        },
      ],
    }),
  );

  server.registerTool(
    TOOL_NAMES.start,
    {
      title: 'Start an audit',
      description: `Returns the head commit and whether the tree is dirty, the skills (\`SKILL.md\`) and instruction files (\`CLAUDE.md\`, \`AGENTS.md\`) with their reference files, how many passages of each audited file are tied by markers or build, statically matched by a declared \`#heading\` target (not run), or have unknown protection, the files left out because git ignores them, the method to follow, and hints: findings of a JS/TS-only static scan for four rules, which are unverified leads. Pass \`paths\`, \`exclude\`, and/or \`sample\` (with optional \`seed\`) to scope or randomly sample large doc sets, or \`hints: false\` to skip the static scan.`,
      inputSchema: {
        root: rootSchema,
        hints: z.boolean().optional().describe('Run the JS/TS static scan for hints. Default: true.'),
        paths: z
          .array(z.string().trim().min(1))
          .max(LIMITS.maxAuditedFiles)
          .optional()
          .describe('Optional files, folders, or glob patterns of Markdown docs to audit (relative to `root`), e.g. `["docs/notes/**/*.md"]` or `["skills/auth/"]`.'),
        exclude: z
          .array(z.string().trim().min(1))
          .max(LIMITS.maxAuditedFiles)
          .optional()
          .describe('Optional files, folders, or glob patterns to leave out (e.g. recently checked notes or archived docs).'),
        sample: z
          .number()
          .int()
          .min(1)
          .max(LIMITS.maxAuditedFiles)
          .optional()
          .describe('Optional maximum number of candidate Markdown files to pick at random for a partial audit.'),
        seed: z
          .union([z.string(), z.number()])
          .optional()
          .describe('Optional seed for reproducible sampling when `sample` is set.'),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ root, hints, paths, exclude, sample, seed }, extra) => {
      try {
        const { root: at, source } = await checkout(root, extra);
        const result = startAudit(at, hints ?? true, source, { paths, exclude, sample, seed });
        const declaredFiles = result.passages.filter((f) => f.declaredTargets?.length);
        const selectionLines = result.selection
          ? [
              `Selection (${result.selection.files.length} of ${result.selection.pool} candidate Markdown file${result.selection.pool === 1 ? '' : 's'}${result.selection.sampled ? ', sampled' : ''}, exactScope: true):`,
              ...result.selection.files.map((p) => `- ${p}`),
              `Pass these paths in \`auditedFiles\` with \`exactScope: true\` when calling \`${TOOL_NAMES.check}\` and \`${TOOL_NAMES.review}\`.`,
            ]
          : [];
        const text = [
          `Checkout: ${result.root}, ${result.commit ? `commit ${result.commit.slice(0, 12)}` : 'not a Git repository'}${result.dirty ? ', with uncommitted changes' : ''}.`,
          `Allowed folders: ${ROOT_SOURCES[source]}.`,
          `Skills (${result.skills.length}):`,
          ...result.skills.map((s) => `- ${s.path}${s.references.length ? ` (references: ${s.references.join(', ')})` : ''}`),
          ...(result.instructions.length
            ? [
                `Instruction files (${result.instructions.length}${result.skills.length ? ', audited if asked' : ''}):`,
                ...result.instructions.map((s) => `- ${s.path}${s.references.length ? ` (references: ${s.references.join(', ')})` : ''}`),
              ]
            : []),
          ...selectionLines,
          ...(declaredFiles.length
            ? [
                'Declared heading targets found statically (not run; inspect existing tests before adding any):',
                ...declaredFiles.flatMap((f) =>
                  f.declaredTargets!.map((t) => `- ${t.unitId ? `\`${t.unitId}\` in ` : ''}${t.testFile}:${t.line} -> ${t.target}`),
                ),
              ]
            : []),
          ...(result.ignored.length ? [`Left out (${result.ignored.length}), because git ignores ${result.ignored.length === 1 ? 'it' : 'them'}: ${IGNORED_REASON}.`, ...result.ignored.map((p) => `- ${p}`)] : []),
          ...result.skillLimits.map((l) => `Skill discovery stopped early: ${l}`),
          '',
          'Method:',
          methodText(),
        ];
        if (result.hints) {
          text.push('', `Hints (${result.hints.items.length}). ${HINTS_NOTE}`);
          text.push(...result.hints.items.map((h) => `- ${h.rule}: ${h.doc}${h.source ? ` vs ${h.source}` : ''}. ${h.explanation}`));
          text.push(...result.hints.problems.map((p) => `Scan limit: ${p}`));
        }
        return { content: [{ type: 'text' as const, text: text.join('\n') }], structuredContent: { ...result } };
      } catch (err) {
        return errorResult((err as Error).message);
      }
    },
  );

  server.registerTool(
    TOOL_NAMES.check,
    {
      title: 'Check findings',
      description: `Validates ${LIMITS.minFindings} to ${LIMITS.maxFindings} findings against the checkout as it is now, and stores nothing. A quote matches when it occurs in the cited lines after whitespace is collapsed. Each item gets its own result; a rejected item names the field and, for a citation, returns the text at the cited lines now. Pass \`auditedFiles\` when checking findings in scoped or sampled Markdown files outside \`SKILL.md\`/\`CLAUDE.md\`/\`AGENTS.md\`.`,
      inputSchema: {
        root: rootSchema,
        findings: z.array(item).min(LIMITS.minFindings).max(LIMITS.maxFindings).describe('The findings to check.'),
        auditedFiles: z
          .array(z.string().trim().min(1))
          .max(LIMITS.maxAuditedFiles)
          .optional()
          .describe('Optional scoped or sampled Markdown paths being audited, relative to `root` (pass `selection.files` from `audit_start` when auditing custom paths or samples).'),
        exactScope: z
          .boolean()
          .optional()
          .describe('When `true`, treat `auditedFiles` as the exact file set without expanding linked Markdown references. Pass `exactScope: true` whenever forwarding `selection.files` from `audit_start`.'),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ root, findings, auditedFiles, exactScope }, extra) => {
      try {
        const at = (await checkout(root, extra)).root;
        const skillFiles = discoverSkillFiles(at);
        let explicitSelection: { auditedFiles: string[]; exactScope: boolean; entries: { path: string; references: string[] }[]; allowedFiles: Set<string> } | undefined;
        if (auditedFiles !== undefined) {
          const resolved = resolveAuditedEntries(at, auditedFiles, skillFiles, exactScope ?? false);
          if (!resolved.ok) {
            return {
              isError: true as const,
              content: [{ type: 'text' as const, text: ['Check rejected: fix `auditedFiles` and call again.', ...resolved.errors.map((e) => `- ${e}`)].join('\n') }],
              structuredContent: { ok: false, accepted: 0, rejected: 0, results: [], auditedFilesErrors: resolved.errors },
            };
          }
          explicitSelection = resolved.scope;
        }
        const outcome = checkFindings(at, findings, skillFiles, explicitSelection);
        const text = [`${outcome.accepted} accepted, ${outcome.rejected} rejected.`, ...rejectionsText(outcome)];
        const { findings: _, ...structured } = outcome;
        return { content: [{ type: 'text' as const, text: text.join('\n') }], structuredContent: { ...structured } };
      } catch (err) {
        return errorResult((err as Error).message);
      }
    },
  );

  registerAppTool(
    server,
    TOOL_NAMES.review,
    {
      title: 'Show the review',
      description: `Call once, at the end, also when there are no findings. Pass the audited paths (entry paths such as \`SKILL.md\`, \`CLAUDE.md\`, \`AGENTS.md\`, or \`selection.files\` from a scoped/sampled \`audit_start\`) in \`auditedFiles\` so the review, stale-file share, and Protect options stay scoped to what you audited even when \`findings\` is empty. Validates the findings as ${TOOL_NAMES.check} does and renders nothing if one fails or if two fixes overlap in a file. Returns the review: each finding with its cited lines, the diff of each fix, one entry per file, what was not checked, drift/severity summary stats, the passage protection summary (markers/build, statically declared heading targets not run, and passages with unknown protection), and a review ID. Then ask the user in the chat which findings to fix and whether to protect them.`,
      inputSchema: {
        root: rootSchema,
        findings: z.array(item).max(LIMITS.maxFindings).describe('Every finding of the audit.'),
        notChecked: z
          .array(z.string().trim().min(1).max(LIMITS.notCheckedLength))
          .max(LIMITS.notChecked)
          .optional()
          .describe('What you could not check, one entry each.'),
        auditedFiles: z
          .array(z.string().trim().min(1))
          .max(LIMITS.maxAuditedFiles)
          .optional()
          .describe(
            'Audited Markdown paths relative to `root`: either entry paths (`SKILL.md`, `CLAUDE.md`, `AGENTS.md`) or explicit/sampled Markdown files from `audit_start` (`selection.files`). Pass this on every review, including clean audits with `findings: []`, so `passages`, stale-file counts, and Protect actions stay scoped to what was audited. Omit only for legacy callers. Passing `[]` scopes the review to no documents (`passages: []`) and rejects any findings.',
          ),
        exactScope: z
          .boolean()
          .optional()
          .describe('When `true`, treat `auditedFiles` as the exact file set without expanding linked Markdown references. Pass `exactScope: true` whenever forwarding `selection.files` from `audit_start`.'),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
      _meta: {
        ui: { resourceUri: AUDIT_APP_RESOURCE_URI },
        'com.google.antigravity/ui': {
          entrypoints: [{ type: 'aux_pane', title: 'SkillUnit Audit', hideFloatingComposer: true }],
        },
      },
    },
    async ({ root, findings, notChecked, auditedFiles, exactScope }, extra) => {
      try {
        const at = (await checkout(root, extra)).root;
        const skillFiles = discoverSkillFiles(at);
        let explicitSelection: { auditedFiles: string[]; exactScope: boolean; entries: { path: string; references: string[] }[]; allowedFiles: Set<string> } | undefined;
        if (auditedFiles !== undefined) {
          const resolved = resolveAuditedEntries(at, auditedFiles, skillFiles, exactScope ?? false);
          if (!resolved.ok) {
            return {
              isError: true as const,
              content: [{ type: 'text' as const, text: ['No review: fix these and call again.', ...resolved.errors.map((e) => `- ${e}`)].join('\n') }],
              structuredContent: { ok: false, accepted: 0, rejected: 0, results: [], auditedFilesErrors: resolved.errors },
            };
          }
          explicitSelection = resolved.scope;
        }
        const outcome = checkFindings(at, findings, skillFiles, explicitSelection);
        const overlaps = outcome.ok ? overlappingFixes(outcome.findings) : [];
        if (!outcome.ok || overlaps.length) {
          const text = [
            'No review: fix these and call again.',
            ...rejectionsText(outcome),
            ...overlaps.map((o) => `- The fixes of \`${o.ids[0]}\` and \`${o.ids[1]}\` overlap in ${o.path}: merge them into one finding.`),
          ];
          const { findings: _, ...structured } = outcome;
          return {
            isError: true as const,
            content: [{ type: 'text' as const, text: text.join('\n') }],
            structuredContent: { ...structured, overlaps },
          };
        }
        const review = buildReview(at, outcome.findings, notChecked ?? [], skillFiles, explicitSelection);
        return {
          content: [{ type: 'text' as const, text: renderReviewMarkdown(review) }],
          structuredContent: { review },
        };
      } catch (err) {
        return errorResult((err as Error).message);
      }
    },
  );

  server.registerPrompt(
    PROMPT_NAME,
    {
      title: 'Audit the skills or instruction files of a checkout',
      description: 'Audit the agent skills (`SKILL.md`) or instruction files (`CLAUDE.md`, `AGENTS.md`) of a local checkout against its code, and show the findings once.',
      argsSchema: { root: z.string().optional().describe(ROOT_DESCRIPTION) },
    },
    async ({ root }) => ({
      messages: [
        {
          role: 'user' as const,
          content: {
            type: 'text' as const,
            text: [
              `Audit the agent skills (or \`CLAUDE.md\` / \`AGENTS.md\` instruction files if there are no skills) of ${root ? `\`${root}\`` : 'the repository you are working in'} against its code with the SkillUnit Audit tools. Call \`${TOOL_NAMES.start}\` with \`root\` set to ${root ? `\`${root}\`` : 'its absolute path'}, then follow the method, passing the same \`root\` to every tool:`,
              '',
              methodText(),
            ].join('\n'),
          },
        },
      ],
    }),
  );

  return { server };
}
