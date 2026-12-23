/** Builds the review from checked findings: no store, the same input gives the same review. */
import { createHash } from 'node:crypto';
import { basename } from 'node:path';
import type { SkillFiles } from './findings.js';
import { skillPassages } from './passages.js';
import { inspectSnapshot } from './security.js';
import { fileChanges, formatRange, type AuditReview, type FilePassages, type ReviewFinding } from './review.js';

interface Overlap {
  path: string;
  ids: [string, string];
}

/** Pairs of fixes in one file whose cited lines overlap. */
export function overlappingFixes(findings: ReviewFinding[]): Overlap[] {
  const fixed = findings.filter((f) => f.fix);
  const overlaps: Overlap[] = [];
  for (let i = 0; i < fixed.length; i++) {
    for (let j = i + 1; j < fixed.length; j++) {
      const a = fixed[i]!.doc;
      const b = fixed[j]!.doc;
      if (a.path === b.path && a.start <= b.end && b.start <= a.end) {
        overlaps.push({ path: a.path, ids: [fixed[i]!.input.id, fixed[j]!.input.id] });
      }
    }
  }
  return overlaps;
}

/** A digest of the findings as sent, of the lines they cite, of `notChecked` and of the passages: a changed block changes it. */
function reviewId(findings: ReviewFinding[], notChecked: string[], passages: FilePassages[], auditedFiles?: string[]): string {
  const hash = createHash('sha256');
  hash.update(JSON.stringify({ findings: findings.map((f) => f.input), notChecked, passages, ...(auditedFiles !== undefined ? { auditedFiles } : {}) }));
  for (const f of findings) {
    for (const cited of [f.doc, f.source]) {
      if (!cited) continue;
      hash.update(`\0${formatRange(cited)}\0${cited.lines.join('\n')}`);
    }
  }
  return `rev-${hash.digest('hex').slice(0, 16)}`;
}

/** Legacy inference when `auditedFiles` is omitted: `skills` (or `instructions` when `skills` is empty), plus any instruction entry a finding cites. */
function reviewedEntries(findings: ReviewFinding[], skillFiles: Pick<SkillFiles, 'skills' | 'instructions'>) {
  if (!skillFiles.skills.length) return skillFiles.instructions;
  if (!skillFiles.instructions.length) return skillFiles.skills;
  const cited = new Set(findings.map((f) => f.doc.path));
  const citedInstructions = skillFiles.instructions.filter((e) => [e.path, ...e.references].some((p) => cited.has(p)));
  const citedSkills = skillFiles.skills.filter((e) => [e.path, ...e.references].some((p) => cited.has(p)));
  if (citedInstructions.length && !citedSkills.length) return citedInstructions;
  return [...skillFiles.skills, ...citedInstructions];
}

export function buildReview(
  root: string,
  findings: ReviewFinding[],
  notChecked: string[],
  skillFiles: Pick<SkillFiles, 'skills' | 'instructions'>,
  explicitSelection?: { auditedFiles: string[]; entries: { path: string; references: string[] }[] },
): AuditReview {
  const snapshot = inspectSnapshot(root);
  const entries = explicitSelection ? explicitSelection.entries : reviewedEntries(findings, skillFiles);
  const passages = skillPassages(root, entries);
  const auditedFiles = explicitSelection?.auditedFiles;
  return {
    reviewId: reviewId(findings, notChecked, passages, auditedFiles),
    root,
    project: basename(root),
    commit: snapshot.commit,
    dirty: snapshot.dirty,
    findings,
    files: fileChanges(findings),
    notChecked,
    ...(auditedFiles !== undefined ? { auditedFiles } : {}),
    passages,
  };
}
