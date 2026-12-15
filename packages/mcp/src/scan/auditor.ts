import manifest from '../../package.json' with { type: 'json' };
import { discoverSkillsAndReferences } from './discover.js';
import { parseMarkdownDocument } from './markdown-parser.js';
import { createFsRepoReader, createGitRepoReader } from './repo-reader.js';
import { retrieveCandidatePassages } from './retriever.js';
import { evaluateAuditRules } from './rules.js';
import { analyzeRepositorySource } from './source-analyzer.js';
import { checkTypeScriptSnippets } from './ts-snippet-checker.js';
import type {
  AuditFinding,
  AuditOptions,
  AuditReport,
  CategoryCounts,
  ClaimAccounting,
  FindingStatus,
} from './types.js';

export const AUDITOR_VERSION = manifest.version;

function emptyCounts(): Record<FindingStatus, number> {
  return { confirmed: 0, potential: 0, verified: 0, unknown: 0 };
}

function summarizeByCategory(findings: AuditFinding[], verifiedChecks: AuditFinding[]): CategoryCounts {
  const linksAndPaths = emptyCounts();
  const contracts = emptyCounts();
  const imports = emptyCounts();
  const tsSnippets = emptyCounts();
  const cli = emptyCounts();
  const mcp = emptyCounts();
  const apiAndCatalogs = emptyCounts();

  const tally = (item: AuditFinding) => {
    const prefix = item.ruleId.split('/')[0]!;
    if (prefix === 'doc') {
      linksAndPaths[item.status]++;
      return;
    }
    contracts[item.status]++;
    if (prefix === 'import') imports[item.status]++;
    else if (prefix === 'ts') tsSnippets[item.status]++;
    else if (prefix === 'cli') cli[item.status]++;
    else if (prefix === 'mcp') mcp[item.status]++;
    else apiAndCatalogs[item.status]++;
  };

  for (const f of findings) tally(f);
  for (const v of verifiedChecks) tally(v);

  return {
    linksAndPaths,
    contracts,
    byContractFamily: { imports, tsSnippets, cli, mcp, apiAndCatalogs },
  };
}

export function auditRepository(options: AuditOptions): AuditReport {
  const startMs = Date.now();
  const reader = options.commit
    ? createGitRepoReader(options.root, options.commit)
    : createFsRepoReader(options.root);

  const discovery = discoverSkillsAndReferences(reader, {
    explicitSkillPaths: options.skillPaths,
    maxMarkdownFiles: options.limits?.maxMarkdownFiles,
    maxMarkdownBytes: options.limits?.maxMarkdownBytes,
    maxReferenceDepth: options.limits?.maxReferenceDepth,
    exclude: options.excludeSkillFiles ? new Set(options.excludeSkillFiles) : undefined,
  });

  const parsedDocs = discovery.files.map((f) => parseMarkdownDocument(f.path, f.content));

  const referencedPackages = new Set<string>();
  for (const doc of parsedDocs) {
    for (const imp of doc.imports) {
      if (imp.specifier.startsWith('.') || imp.specifier.startsWith('/')) continue;
      const parts = imp.specifier.split('/');
      const pkgName = imp.specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]!;
      referencedPackages.add(pkgName);
    }
    for (const cmd of doc.shellCommands) {
      if (cmd.npxPackage) referencedPackages.add(cmd.npxPackage);
      referencedPackages.add(cmd.executable);
    }
  }

  const sourceFacts = analyzeRepositorySource(reader, {
    maxSourceFiles: options.limits?.maxSourceFiles,
    maxSourceBytes: options.limits?.maxSourceBytes,
    referencedPackages,
  });

  const ruleRes = evaluateAuditRules(reader, parsedDocs, sourceFacts);
  const tsRes = checkTypeScriptSnippets(reader, parsedDocs, sourceFacts);

  const findings = [...ruleRes.findings, ...tsRes.findings];
  const verifiedChecks = [...ruleRes.verifiedChecks, ...tsRes.verifiedChecks];

  const counts = emptyCounts();
  counts.verified = verifiedChecks.length;
  for (const f of findings) counts[f.status]++;

  const summaryByCategory = summarizeByCategory(findings, verifiedChecks);

  let exportedCount = 0;
  for (const m of sourceFacts.exportsByPackage.values()) exportedCount += m.size;

  const skippedFiles = [...discovery.skippedFiles, ...sourceFacts.skippedSourceFiles];
  const incompleteReasonsSet = new Set<string>(discovery.incompleteReasons);
  if (discovery.skillsDiscovered.length === 0) {
    incompleteReasonsSet.add('No SKILL.md files discovered');
  }
  if (sourceFacts.skippedSourceFiles.some((s) => s.reason.includes('maxSourceFiles'))) {
    incompleteReasonsSet.add('Source file analysis limit reached');
  }
  const incompleteReasons = [...incompleteReasonsSet];

  // Build explicit ClaimAccounting separating occurrences, unique symbols, unique claims,
  // checked examples, verification depth, and omissions by reason.
  const allItems = [...findings, ...verifiedChecks];
  const uniqueClaimsSet = new Set<string>();
  const uniqueSymbolsSet = new Set<string>();
  const checkedExamplesSet = new Set<string>();
  const verificationDepth = {
    nameResolution: 0,
    argumentValidation: 0,
    tsCompilation: 0,
    catalogCompleteness: 0,
    linkResolution: 0,
  };

  for (const item of allItems) {
    uniqueClaimsSet.add(item.causeKey ?? `${item.ruleId}|${item.docLocation.path}:${item.docLocation.startLine}`);
    const symMatch = item.causeKey?.split('|')[2];
    if (symMatch && (item.ruleId.startsWith('import/') || item.ruleId.startsWith('mcp/'))) {
      uniqueSymbolsSet.add(symMatch);
    }
    if (item.status === 'verified') {
      if (item.ruleId === 'import/verified') {
        verificationDepth.nameResolution++;
      } else if (item.ruleId === 'ts/snippet-verified') {
        verificationDepth.tsCompilation++;
        checkedExamplesSet.add(`${item.docLocation.path}:${item.docLocation.startLine}-${item.docLocation.endLine}`);
      } else if (item.ruleId === 'cli/verified' || item.ruleId === 'mcp/invocation-verified') {
        verificationDepth.argumentValidation++;
        checkedExamplesSet.add(`${item.docLocation.path}:${item.docLocation.startLine}-${item.docLocation.endLine}`);
      } else if (
        item.ruleId === 'mcp/catalog-verified' ||
        item.ruleId === 'catalog/workspace-packages-verified'
      ) {
        verificationDepth.catalogCompleteness++;
      } else if (item.ruleId.startsWith('doc/')) {
        verificationDepth.linkResolution++;
      } else if (item.ruleId === 'mcp/tool-verified' || item.ruleId === 'cli/npx-package-verified') {
        verificationDepth.nameResolution++;
      }
    }
  }

  const byReason: Record<string, number> = { ...ruleRes.omissionCounts };
  for (const sk of tsRes.skippedSnippets) {
    byReason[sk.reason] = (byReason[sk.reason] ?? 0) + 1;
  }
  if (skippedFiles.length > 0) {
    byReason['skipped-files-by-cap-or-size'] = skippedFiles.length;
  }
  const skippedTotal = Object.values(byReason).reduce((a, b) => a + b, 0);
  const checkedTotal =
    summaryByCategory.contracts.confirmed +
    summaryByCategory.contracts.potential +
    summaryByCategory.contracts.verified;
  const unresolvedTotal = summaryByCategory.contracts.unknown;
  const claimAccounting: ClaimAccounting = {
    occurrences: findings.length,
    uniqueSymbols: uniqueSymbolsSet.size,
    uniqueClaims: uniqueClaimsSet.size,
    checkedExamples: checkedExamplesSet.size,
    verificationDepth,
    omissions: {
      eligible: checkedTotal + unresolvedTotal + skippedTotal,
      checked: checkedTotal,
      unresolved: unresolvedTotal,
      skipped: skippedTotal,
      byReason,
    },
    note: 'A name match cannot certify an invocation, whole example, or skill. Links are counted separately from API/CLI/MCP contracts.',
  };

  const report: AuditReport = {
    auditorVersion: AUDITOR_VERSION,
    root: reader.root,
    commit: reader.commit,
    elapsedMs: Date.now() - startMs,
    coverage: {
      skillsDiscovered: discovery.skillsDiscovered,
      markdownFilesAnalyzed: discovery.files.map((f) => f.path),
      skippedFiles,
      packagesAnalyzed: sourceFacts.packages.length,
      sourceFilesAnalyzed: sourceFacts.sourceFilesAnalyzed,
      packageCoverage: sourceFacts.packageCoverage,
      cliCommandsDiscovered: sourceFacts.cliCommands.length,
      exportedSymbolsDiscovered: exportedCount,
      mcpToolsDiscovered: sourceFacts.mcpTools.length,
      mcpServersDiscovered: sourceFacts.mcpServers.map((s) => ({
        serverId: s.serverId,
        serverName: s.serverName,
        sourcePath: s.sourcePath,
        line: s.line,
        toolCount: s.tools.length,
        toolNames: s.tools.map((t) => t.name),
        duplicateNames: s.duplicateNames,
        hasDynamicRegistration: s.hasDynamicRegistration,
      })),
      incompleteAnalysis: incompleteReasons.length > 0,
      incompleteReasons,
    },
    counts,
    summaryByCategory,
    findings,
    verifiedChecks,
    claimAccounting,
  };

  if (options.includeCandidateRetrieval) {
    report.candidateRetrieval = retrieveCandidatePassages(parsedDocs, sourceFacts);
  }

  return report;
}
