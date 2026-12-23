/** The App's HTML, and the review as Markdown for hosts without Apps. */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DECLARED_TARGETS_HEADING,
  FINDING_SEVERITIES,
  FIX_UNCHECKED,
  PROTECTION_UNKNOWN_HEADING,
  PROTECT_CHECKS,
  buildHandoffMessage,
  buildProtectAllMessage,
  canAccept,
  fence,
  formatRange,
  type AuditReview,
  type CitedLines,
  type FilePassages,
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

/** The audited files with passages whose protection is unknown, from the review. */
export const untiedFiles = (review: AuditReview) => (review.passages ?? []).filter((f) => f.untied.length);

/** The audited files with statically detected `#heading` targets (not verified by running tests). */
export const declaredTargetFiles = (review: AuditReview) => (review.passages ?? []).filter((f) => f.declaredTargets?.length);

/** One line per audited file with passages whose protection is unknown, as the review shows it. */
export const tiedLine = (f: Pick<FilePassages, 'path' | 'tied' | 'targeted' | 'total' | 'untied'>) => {
  const parts: string[] = [];
  if (f.tied > 0) parts.push(`${f.tied} of ${f.total} tied`);
  if (f.targeted) parts.push(`${f.targeted} declared target${f.targeted === 1 ? '' : 's'} (not run)`);
  parts.push(`${f.untied.length} of ${f.total} protection unknown`);
  return `${f.path}: ${parts.join('; ')}`;
};

/** What the user can do with passages whose protection is unknown, after the findings. */
export const PROTECT_THE_REST_OFFER =
  'The user can ask to protect the rest: inspect existing tests first, then tie uncovered code-backed passages to SkillUnit tests.' as const;

/** The review as Markdown, ending with what the agent does next. */
export function renderReviewMarkdown(review: AuditReview): string {
  const fixable = review.findings.filter(canAccept);
  const runtime = review.findings.filter((f) => !canAccept(f));
  const commit = review.commit ? ` at ${review.commit.slice(0, 12)}${review.dirty ? ', with uncommitted changes' : ''}` : '';
  const sevParts = FINDING_SEVERITIES.map((s) => {
    const n = review.stats?.bySeverity[s] ?? fixable.filter((f) => f.input.severity === s).length;
    return n > 0 ? `${n} ${s}` : null;
  }).filter((x): x is string => x !== null);
  const sevSuffix = sevParts.length ? ` (${sevParts.join(', ')})` : '';
  const out = [
    `# SkillUnit Audit review ${review.reviewId}`,
    '',
    `${review.project}${commit}: ${plural(fixable.length, 'contradiction')}${sevSuffix}, ${plural(runtime.length, 'claim')} that need${runtime.length === 1 ? 's' : ''} runtime.`,
  ];
  if (review.stats && review.stats.auditedFiles > 0 && (review.stats.auditedFiles > 1 || review.auditedFiles !== undefined)) {
    out.push(
      `${review.stats.staleFiles} of ${plural(review.stats.auditedFiles, 'audited file')} had contradictions (${review.stats.staleSharePct}%).`,
    );
  }
  fixable.forEach((f, i) => {
    const sevTag = f.input.severity ? `[${f.input.severity}] ` : '';
    out.push('', `## ${i + 1}. ${sevTag}${f.input.title} (\`${f.input.id}\`)`, '', f.input.explanation, '', `Skill, \`${formatRange(f.doc)}\`:`, '', fence(numbered(f.doc)));
    if (f.source) out.push('', `Code, \`${formatRange(f.source)}\`:`, '', fence(numbered(f.source)));
    if (f.fix) out.push('', 'Fix:', '', fence(f.fix.diff, 'diff'));
    else out.push('', 'No replacement given.');
  });
  if (runtime.length) {
    out.push('', '## Needs runtime', '');
    for (const f of runtime) {
      const sevTag = f.input.severity ? `[${f.input.severity}] ` : '';
      out.push(`- ${sevTag}**${f.input.title}** (\`${f.input.id}\`, \`${formatRange(f.doc)}\`): ${f.input.explanation}`);
    }
  }
  if (review.notChecked.length) {
    out.push('', '## Not checked', '', ...review.notChecked.map((n) => `- ${n}`));
  }
  if (review.files.length) {
    out.push('', '## Files', '', ...review.files.map((f) => `- \`${f.path}\` +${f.added} ${MINUS}${f.removed}`));
  }
  const declared = declaredTargetFiles(review);
  if (declared.length) {
    out.push(
      '',
      `## ${DECLARED_TARGETS_HEADING}`,
      '',
      'This read-only server does not run tests; static inspection found these declared SkillUnit heading targets:',
      ...declared.map((f) => {
        const refs = f
          .declaredTargets!.map((t) => `${t.unitId ? `\`${t.unitId}\` in ` : ''}\`${t.testFile}:${t.line}\` (\`${t.target}\`)`)
          .join(', ');
        return `- \`${f.path}\` (${f.targeted ?? 0} of ${f.total} passages matched statically): ${refs}`;
      }),
    );
  }
  const untied = untiedFiles(review);
  if (untied.length) {
    out.push('', `## ${PROTECTION_UNKNOWN_HEADING}`, '', ...untied.map((f) => `- \`${f.path}\`${tiedLine(f).slice(f.path.length)}${f.error ? ` (${f.error})` : ''}`), '', PROTECT_THE_REST_OFFER);
  }
  const files = untied.map((f) => f.path);
  out.push('', '## Next step', '');
  if (!fixable.length) {
    out.push('Nothing to fix. Tell the user what was not checked, and change no file.');
    if (untied.length) {
      out.push(
        'Tell them they can ask to protect the rest of the audited documents. If they ask, follow this message, keeping only the files they chose:',
        '',
        fence(buildProtectAllMessage(review, files), 'text'),
      );
    }
  } else {
    out.push(
      `Ask the user in the chat which findings to fix (accept or skip each one) and whether to protect them with SkillUnit. Tell them what each does: ${FIX_UNCHECKED} ${PROTECT_CHECKS} Change no file before they answer.`,
      'Then follow this message, keeping only the findings they accepted, listing the others as skipped, leaving skipped passages untouched, and leaving out the step that protects when they do not want it:',
      '',
      fence(buildHandoffMessage(review, { acceptedIds: fixable.map((f) => f.input.id), skippedIds: [], protect: 'fixed' }), 'text'),
    );
    if (untied.length) {
      out.push(
        '',
        'If they also ask to protect the rest, follow this message after that one, keeping only the files they chose and excluding any passage that contains a finding they skipped:',
        '',
        fence(buildProtectAllMessage(review, files, { fixedIds: fixable.map((f) => f.input.id), fixesProtected: true }), 'text'),
      );
    }
  }
  return `${out.join('\n')}\n`;
}
