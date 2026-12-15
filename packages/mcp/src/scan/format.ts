import type { AuditFinding, AuditReport } from './types.js';

interface GroupedFindings {
  key: string;
  representative: AuditFinding;
  items: AuditFinding[];
}

function groupFindingsByCause(findings: AuditFinding[]): GroupedFindings[] {
  const groups = new Map<string, GroupedFindings>();
  for (const f of findings) {
    const key = f.causeKey ? `${f.status}|${f.ruleId}|${f.causeKey}` : f.id;
    let g = groups.get(key);
    if (!g) {
      g = { key, representative: f, items: [] };
      groups.set(key, g);
    }
    g.items.push(f);
  }
  return [...groups.values()];
}

function formatGroupedLocations(items: AuditFinding[]): string {
  const byFile = new Map<string, string[]>();
  for (const f of items) {
    const span =
      f.docLocation.endLine !== f.docLocation.startLine
        ? `${f.docLocation.startLine}-${f.docLocation.endLine}`
        : `${f.docLocation.startLine}`;
    const list = byFile.get(f.docLocation.path) ?? [];
    list.push(span);
    byFile.set(f.docLocation.path, list);
  }
  const parts: string[] = [];
  for (const [file, spans] of byFile.entries()) {
    const preview = spans.length > 10 ? `${spans.slice(0, 10).join(', ')} (+${spans.length - 10} more)` : spans.join(', ');
    parts.push(`${file} (lines ${preview})`);
  }
  return parts.join('; ');
}

export function formatTerminalReport(report: AuditReport): string {
  const lines: string[] = [];
  const grouped = groupFindingsByCause(report.findings);
  const c = report.summaryByCategory.contracts;
  const lp = report.summaryByCategory.linksAndPaths;

  lines.push(`SkillUnit Audit v${report.auditorVersion} (offline deterministic)`);
  lines.push(`Root: ${report.root}${report.commit ? ` @ ${report.commit.slice(0, 10)}` : ''}`);
  lines.push(
    `Coverage: ${report.coverage.skillsDiscovered.length} skill(s), ${report.coverage.markdownFilesAnalyzed.length} Markdown file(s), ${report.coverage.packagesAnalyzed} package(s), ${report.coverage.sourceFilesAnalyzed} source file(s) (${report.elapsedMs}ms)`,
  );
  lines.push(
    `Facts discovered: ${report.coverage.cliCommandsDiscovered} CLI command(s), ${report.coverage.exportedSymbolsDiscovered} export(s), ${report.coverage.mcpToolsDiscovered} MCP tool(s)`,
  );
  lines.push(
    `Contract checks (API/CLI/MCP): ${c.confirmed} confirmed · ${c.potential} potential · ${c.unknown} unknown · ${c.verified} verified`,
  );
  lines.push(
    `Links & repo paths:            ${lp.confirmed} confirmed · ${lp.potential} potential · ${lp.unknown} unknown · ${lp.verified} verified`,
  );
  lines.push(
    `Total findings: ${report.counts.confirmed} confirmed · ${report.counts.potential} potential · ${report.counts.unknown} unknown · ${report.counts.verified} verified (${grouped.length} distinct cause(s))`,
  );

  if (report.coverage.skippedFiles.length > 0) {
    lines.push(`Skipped files: ${report.coverage.skippedFiles.length}`);
  }
  if (report.coverage.incompleteAnalysis) {
    lines.push(`Incomplete analysis: ${report.coverage.incompleteReasons.join('; ')}`);
  }

  const totalContractActivity = c.confirmed + c.potential + c.unknown + c.verified;
  if (report.findings.length === 0) {
    lines.push('\nNo deterministic discrepancies found in discovered skills.');
    if (totalContractActivity === 0 && report.coverage.skillsDiscovered.length > 0) {
      lines.push(
        'Note: 0 API/CLI/MCP contract checks matched local source facts (skills may be contributor/workflow guides, external runtime APIs, or unsupported frameworks).',
      );
    }
    if (report.verifiedChecks.length > 0) {
      const contractExamples = report.verifiedChecks.filter((v) => !v.ruleId.startsWith('doc/'));
      const sample = (contractExamples.length > 0 ? contractExamples : report.verifiedChecks).slice(0, 3);
      lines.push(`Verified ${report.verifiedChecks.length} static check(s) (${c.verified} contract, ${lp.verified} link/path). Examples:`);
      for (const v of sample) {
        const docLoc = `${v.docLocation.path}:${v.docLocation.startLine}`;
        const srcLoc = v.sourceLocation ? `${v.sourceLocation.path}:${v.sourceLocation.startLine}` : 'n/a';
        lines.push(`  [VERIFIED] ${v.ruleId} — ${docLoc} -> ${srcLoc}: ${v.explanation}`);
      }
    }
    return lines.join('\n');
  }

  lines.push('');
  for (const g of grouped) {
    const f = g.representative;
    const srcLoc = f.sourceLocation
      ? `${f.sourceLocation.path}:${f.sourceLocation.startLine}`
      : 'n/a';
    if (g.items.length === 1) {
      const docLoc = `${f.docLocation.path}:${f.docLocation.startLine}${f.docLocation.endLine !== f.docLocation.startLine ? `-${f.docLocation.endLine}` : ''}`;
      lines.push(`[${f.status.toUpperCase()}] ${f.ruleId} (${f.id})`);
      lines.push(`  Doc:    ${docLoc}`);
      lines.push(`  Source: ${srcLoc}`);
      lines.push(`  Why:    ${f.explanation}`);
      if (f.correction) {
        lines.push(`  Fix:    ${f.correction}`);
      }
    } else {
      lines.push(`[${f.status.toUpperCase()}] ${f.ruleId} (${g.items.length} occurrences)`);
      lines.push(`  Docs:   ${formatGroupedLocations(g.items)}`);
      lines.push(`  Source: ${srcLoc}`);
      lines.push(`  Why:    ${f.explanation}`);
      if (f.correction) {
        lines.push(`  Fix:    ${f.correction} (apply across all ${g.items.length} occurrences)`);
      }
    }
  }

  return lines.join('\n');
}
