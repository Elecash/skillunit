import { discoverSkillsAndReferences } from './discover.js';
import { parseMarkdownDocument } from './markdown-parser.js';
import { createFsRepoReader, createGitRepoReader } from './repo-reader.js';
import { evaluateAuditRules } from './rules.js';
import { analyzeRepositorySource } from './source-analyzer.js';
import type { AuditOptions, AuditReport, FindingStatus } from './types.js';

export function auditRepository(options: AuditOptions): AuditReport {
  const reader = options.commit
    ? createGitRepoReader(options.root, options.commit)
    : createFsRepoReader(options.root);

  const discovery = discoverSkillsAndReferences(reader, {
    explicitSkillPaths: options.skillPaths,
    followReferences: options.followReferences,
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
      referencedPackages.add(imp.specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]!);
    }
  }

  const sourceFacts = analyzeRepositorySource(reader, {
    maxSourceFiles: options.limits?.maxSourceFiles,
    maxSourceBytes: options.limits?.maxSourceBytes,
    referencedPackages,
  });

  const findings = evaluateAuditRules(parsedDocs, sourceFacts);
  const counts: Record<FindingStatus, number> = { confirmed: 0, potential: 0, unknown: 0 };
  for (const f of findings) counts[f.status]++;

  let exportedCount = 0;
  for (const m of sourceFacts.exportsByPackage.values()) exportedCount += m.size;

  const skippedFiles = [...discovery.skippedFiles, ...sourceFacts.skippedSourceFiles];
  const incompleteReasons = new Set<string>(discovery.incompleteReasons);
  if (discovery.skillsDiscovered.length === 0) incompleteReasons.add('No SKILL.md files discovered');
  if (sourceFacts.skippedSourceFiles.some((s) => s.reason.includes('maxSourceFiles'))) {
    incompleteReasons.add('Source file analysis limit reached');
  }

  return {
    root: reader.root,
    commit: reader.commit,
    coverage: {
      skillsDiscovered: discovery.skillsDiscovered,
      markdownFilesAnalyzed: discovery.files.map((f) => f.path),
      skippedFiles,
      packagesAnalyzed: sourceFacts.packages.length,
      sourceFilesAnalyzed: sourceFacts.sourceFilesAnalyzed,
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
      incompleteAnalysis: incompleteReasons.size > 0,
      incompleteReasons: [...incompleteReasons],
    },
    counts,
    findings,
  };
}
