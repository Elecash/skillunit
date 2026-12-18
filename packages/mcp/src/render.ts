/** The App's HTML, and the review as Markdown for hosts without Apps. */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  FIX_UNCHECKED,
  PROTECT_CHECKS,
  buildHandoffMessage,
  buildProtectAllMessage,
  canAccept,
  fence,
  formatRange,
  type AuditReview,
  type CitedLines,
} from './review.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

const MISSING_APP_HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8" /><title>SkillUnit Audit</title></head>
<body><p>The App of @skillunit/mcp was not built. The review is in the text of the tool result.</p></body>
</html>`;

/** The bundled App: `SKILLUNIT_AUDIT_APP_HTML` when set, else the copy next to the build. */
export function loadAuditAppHtml(): string {
  const envOverride = process.env.SKILLUNIT_AUDIT_APP_HTML;
  const candidates = [
    ...(envOverride ? [resolve(envOverride)] : []),
    resolve(__dirname, 'assets/audit-app.html'),
    resolve(__dirname, '../dist/assets/audit-app.html'),
    resolve(__dirname, '../../../apps/audit-ui/dist/audit-app.html'),
  ];
  for (const path of candidates) {
    if (existsSync(path)) return readFileSync(path, 'utf8');
  }
  return MISSING_APP_HTML;
}

const numbered = (c: CitedLines) => c.lines.map((line, i) => `${c.start + i}: ${line}`).join('\n');
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const MINUS = '−';

/** The skill files with passages no test ties, from the review. */
export const untiedFiles = (review: AuditReview) => (review.passages ?? []).filter((f) => f.untied.length);

/** One line per skill file with untied passages, as the review shows it. */
export const tiedLine = (f: { path: string; tied: number; total: number }) => `${f.path}: ${f.tied} of ${f.total} passages tied to a test`;

/** What the user can do with the untied passages, after the findings. */
export const PROTECT_THE_REST_OFFER = 'The user can ask to protect the rest: to tie these passages to SkillUnit tests.' as const;

/** The review as Markdown, ending with what the agent does next. */
export function renderReviewMarkdown(review: AuditReview): string {
  const fixable = review.findings.filter(canAccept);
  const runtime = review.findings.filter((f) => !canAccept(f));
  const commit = review.commit ? ` at ${review.commit.slice(0, 12)}${review.dirty ? ', with uncommitted changes' : ''}` : '';
  const out = [
    `# SkillUnit Audit review ${review.reviewId}`,
    '',
    `${review.project}${commit}: ${plural(fixable.length, 'contradiction')}, ${plural(runtime.length, 'claim')} that need${runtime.length === 1 ? 's' : ''} runtime.`,
  ];
  fixable.forEach((f, i) => {
    out.push('', `## ${i + 1}. ${f.input.title} (\`${f.input.id}\`)`, '', f.input.explanation, '', `Skill, \`${formatRange(f.doc)}\`:`, '', fence(numbered(f.doc)));
    if (f.source) out.push('', `Code, \`${formatRange(f.source)}\`:`, '', fence(numbered(f.source)));
    if (f.fix) out.push('', 'Fix:', '', fence(f.fix.diff, 'diff'));
    else out.push('', 'No replacement given.');
  });
  if (runtime.length) {
    out.push('', '## Needs runtime', '');
    for (const f of runtime) out.push(`- **${f.input.title}** (\`${f.input.id}\`, \`${formatRange(f.doc)}\`): ${f.input.explanation}`);
  }
  if (review.notChecked.length) {
    out.push('', '## Not checked', '', ...review.notChecked.map((n) => `- ${n}`));
  }
  if (review.files.length) {
    out.push('', '## Files', '', ...review.files.map((f) => `- \`${f.path}\` +${f.added} ${MINUS}${f.removed}`));
  }
  const untied = untiedFiles(review);
  if (untied.length) {
    out.push('', '## Not tied to a test', '', ...untied.map((f) => `- \`${f.path}\`${tiedLine(f).slice(f.path.length)}${f.error ? ` (${f.error})` : ''}`), '', PROTECT_THE_REST_OFFER);
  }
  const files = untied.map((f) => f.path);
  out.push('', '## Next step', '');
  if (!fixable.length) {
    out.push('Nothing to fix. Tell the user what was not checked, and change no file.');
    if (untied.length) {
      out.push(
        'Tell them they can ask to protect the rest of the skill. If they ask, follow this message, keeping only the files they chose:',
        '',
        fence(buildProtectAllMessage(review, files), 'text'),
      );
    }
  } else {
    out.push(
      `Ask the user in the chat which findings to fix (accept or skip each one) and whether to protect them with SkillUnit. Tell them what each does: ${FIX_UNCHECKED} ${PROTECT_CHECKS} Change no file before they answer.`,
      'Then follow this message, keeping only the findings they accepted, listing the others as skipped, and leaving out the step that protects when they do not want it:',
      '',
      fence(buildHandoffMessage(review, { acceptedIds: fixable.map((f) => f.input.id), skippedIds: [], protect: 'fixed' }), 'text'),
    );
    if (untied.length) {
      out.push(
        '',
        'If they also ask to protect the rest of the skill, follow this message after that one, keeping only the files they chose:',
        '',
        fence(buildProtectAllMessage(review, files, { fixedIds: fixable.map((f) => f.input.id), fixesProtected: true }), 'text'),
      );
    }
  }
  return `${out.join('\n')}\n`;
}
