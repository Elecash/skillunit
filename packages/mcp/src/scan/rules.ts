/**
 * Static hint rules for `audit_start`:
 * - `import/invalid-subpath`
 * - `import/missing-export`
 * - `mcp/catalog-omission`
 * - `mcp/enum-omission`
 */
import type { ParsedMarkdownDocument } from './markdown-parser.js';
import type { AuditFinding, DiscoveredSourceFacts } from './types.js';

type AddFinding = (finding: Omit<AuditFinding, 'id'>, dedupKey: string) => void;

function checkImports(doc: ParsedMarkdownDocument, facts: DiscoveredSourceFacts, addFinding: AddFinding): void {
  for (const imp of doc.imports) {
    if (imp.specifier.startsWith('.') || imp.specifier.startsWith('/') || imp.inMigrationOldColumn) continue;
    const matchedPkg = facts.packages
      .filter((p) => imp.specifier === p.name || imp.specifier.startsWith(`${p.name}/`))
      .sort((a, b) => b.name.length - a.name.length)[0];
    if (!matchedPkg) continue;

    const pkgVerTag = matchedPkg.version ? `@${matchedPkg.version}` : '';
    const subpath = imp.specifier === matchedPkg.name ? '.' : `./${imp.specifier.slice(matchedPkg.name.length + 1)}`;

    if (matchedPkg.exportSubpaths.length > 0) {
      const subpathOk = matchedPkg.exportSubpaths.some((pattern) => {
        if (pattern === subpath) return true;
        if (pattern.includes('*')) {
          const re = new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]+')}$`);
          return re.test(subpath);
        }
        return false;
      });
      if (!subpathOk) {
        addFinding(
          {
            ruleId: 'import/invalid-subpath',
            status: 'confirmed',
            docLocation: { path: doc.path, startLine: imp.line, endLine: imp.line },
            sourceLocation: { path: matchedPkg.manifestPath, startLine: 1, endLine: 20 },
            evidence: imp.raw,
            explanation: `Import subpath \`${subpath}\` is not declared in \`exports\` of ${matchedPkg.manifestPath} (${matchedPkg.name}${pkgVerTag}).`,
            scope: { packageName: matchedPkg.name, entryPoint: subpath, version: matchedPkg.version },
          },
          `subpath|${doc.path}|${imp.line}|${imp.specifier}`,
        );
        continue;
      }
    }

    if (!imp.symbols.length && !imp.defaultSymbol) continue;
    const subpathRes = facts.resolveSubpathExports(matchedPkg.name, subpath);
    if (!subpathRes?.entryPath || !subpathRes.complete) continue;

    const typeOnlyImportSet = new Set(imp.typeOnlySymbols);
    for (const sym of imp.symbols) {
      if (subpathRes.symbols.has(sym)) continue;
      const kindLabel = typeOnlyImportSet.has(sym) ? 'type export' : 'static export';
      addFinding(
        {
          ruleId: 'import/missing-export',
          status: 'potential',
          docLocation: { path: doc.path, startLine: imp.line, endLine: imp.line },
          sourceLocation: { path: subpathRes.entryPath, startLine: 1, endLine: 1 },
          evidence: imp.raw,
          explanation: `Imported symbol \`${sym}\` from \`${imp.specifier}\` (${matchedPkg.name}${pkgVerTag}) was not found among ${kindLabel}s resolved from ${subpathRes.entryPath}.`,
          scope: { packageName: matchedPkg.name, entryPoint: subpathRes.entryPath, version: matchedPkg.version },
        },
        `sym|${doc.path}|${imp.line}|${imp.specifier}|${sym}`,
      );
    }
  }
}

function checkMcpCatalogs(doc: ParsedMarkdownDocument, facts: DiscoveredSourceFacts, addFinding: AddFinding): void {
  // 1. Prefix-grouped catalog paragraphs (`**Label** — \`prefix_a\`, ...`)
  for (const group of doc.catalogGroups) {
    const sourceInPrefix = facts.mcpTools.filter((t) => t.prefix === group.prefix);
    if (!sourceInPrefix.length) continue;

    if (facts.hasDynamicMcpRegistration) {
      addFinding(
        {
          ruleId: 'mcp/catalog-omission',
          status: 'unknown',
          docLocation: { path: doc.path, startLine: group.startLine, endLine: group.endLine },
          sourceLocation: { path: sourceInPrefix[0]!.sourcePath, startLine: sourceInPrefix[0]!.line, endLine: sourceInPrefix[0]!.line },
          evidence: group.raw,
          explanation: `Dynamic MCP tool registration detected; static catalog completeness for prefix \`${group.prefix}\` cannot be confirmed.`,
        },
        `mcp-unk|${doc.path}|${group.startLine}|${group.prefix}`,
      );
      continue;
    }

    const documentedTools = new Set<string>();
    for (const m of doc.content.matchAll(/`([a-z][a-z0-9]*_[a-z0-9_]+)`/g)) documentedTools.add(m[1]!);

    const missingTools = sourceInPrefix.filter((t) => !documentedTools.has(t.name));
    if (missingTools.length > 0) {
      const names = missingTools.map((t) => t.name).sort();
      addFinding(
        {
          ruleId: 'mcp/catalog-omission',
          status: 'confirmed',
          docLocation: { path: doc.path, startLine: group.startLine, endLine: group.endLine },
          sourceLocation: { path: missingTools[0]!.sourcePath, startLine: missingTools[0]!.line, endLine: missingTools[0]!.line },
          evidence: group.raw,
          explanation: `Documented \`${group.label}\` catalog lists ${group.items.length} \`${group.prefix}*\` tools, but static MCP tool definitions also register: ${names.map((n) => `\`${n}\``).join(', ')}.`,
        },
        `mcp|${doc.path}|${group.startLine}|${group.prefix}`,
      );
    }
  }

  // 2. Per-server exhaustive MCP heading catalog (`## 1. \`tool_name\`` + frontmatter completeness claim)
  const hcat = doc.headingToolCatalog;
  if (!hcat?.isExhaustiveClaim || !facts.mcpServers.length) return;

  const docToolSet = new Set(hcat.tools);
  const scoredServers = facts.mcpServers
    .map((srv) => {
      const srvNames = new Set(srv.tools.map((t) => t.name));
      const overlapCount = hcat.tools.filter((n) => srvNames.has(n)).length;
      const mentionsServerName = srv.serverName.length >= 3 && doc.content.toLowerCase().includes(srv.serverName.toLowerCase());
      return { srv, overlapCount, mentionsServerName };
    })
    .filter((s) => s.overlapCount >= 2)
    .sort(
      (a, b) =>
        b.overlapCount - a.overlapCount ||
        Number(b.mentionsServerName) - Number(a.mentionsServerName) ||
        a.srv.serverId.localeCompare(b.srv.serverId),
    );
  if (!scoredServers.length) return;

  const top = scoredServers[0]!;
  const tied = scoredServers.filter((s) => s.overlapCount === top.overlapCount && s.mentionsServerName === top.mentionsServerName);
  const alternatives = scoredServers.slice(1).map((s) => `${s.srv.serverName} (${s.srv.sourcePath}, ${s.srv.tools.length} tools)`);

  if (tied.length > 1) {
    addFinding(
      {
        ruleId: 'mcp/catalog-omission',
        status: 'unknown',
        docLocation: { path: doc.path, startLine: hcat.claimLine ?? hcat.startLine, endLine: hcat.endLine },
        sourceLocation: { path: top.srv.sourcePath, startLine: top.srv.line, endLine: top.srv.line },
        evidence: hcat.claimText ?? `${hcat.tools.length} tools in headings`,
        explanation: `Exhaustive MCP tool catalog in ${doc.path} matches multiple MCP servers equally (${tied.map((t) => `${t.srv.serverName} at ${t.srv.sourcePath}`).join(', ')}); server ownership is ambiguous.`,
        scope: {
          serverName: top.srv.serverName,
          serverPath: top.srv.sourcePath,
          alternatives: tied.map((t) => `${t.srv.serverName} (${t.srv.sourcePath})`),
          ambiguityReason: 'Multiple MCP servers share identical tool overlap with this skill.',
        },
      },
      `mcp-srv-ambig|${doc.path}|${hcat.startLine}`,
    );
    return;
  }

  if (top.srv.hasDynamicRegistration) {
    addFinding(
      {
        ruleId: 'mcp/catalog-omission',
        status: 'unknown',
        docLocation: { path: doc.path, startLine: hcat.claimLine ?? hcat.startLine, endLine: hcat.endLine },
        sourceLocation: { path: top.srv.sourcePath, startLine: top.srv.line, endLine: top.srv.line },
        evidence: hcat.claimText ?? `${hcat.tools.length} tools in headings`,
        explanation: `MCP server \`${top.srv.serverName}\` (${top.srv.sourcePath}) registers tools dynamically; catalog completeness cannot be proven statically.`,
        scope: {
          serverName: top.srv.serverName,
          serverPath: top.srv.sourcePath,
          alternatives: alternatives.length ? alternatives : undefined,
        },
      },
      `mcp-srv-dyn|${doc.path}|${top.srv.serverId}`,
    );
    return;
  }

  const missingTools = top.srv.tools.filter((t) => !docToolSet.has(t.name));
  const countMismatch = hcat.claimedCount !== null && hcat.claimedCount !== top.srv.tools.length;
  if (missingTools.length > 0 || countMismatch) {
    const names = missingTools.map((t) => t.name).sort();
    const missingSummary = names.length ? ` omitting ${names.map((n) => `\`${n}\``).join(', ')}` : '';
    const refTool = missingTools[0] ?? top.srv.tools[0]!;
    addFinding(
      {
        ruleId: 'mcp/catalog-omission',
        status: 'confirmed',
        docLocation: { path: doc.path, startLine: hcat.claimLine ?? hcat.startLine, endLine: hcat.claimLine ?? hcat.startLine },
        sourceLocation: { path: refTool.sourcePath, startLine: refTool.line, endLine: refTool.line },
        evidence: hcat.claimText ?? `${hcat.tools.length} tools listed in ${doc.path}`,
        explanation: `Skill claims "${hcat.claimText}" and lists ${hcat.tools.length} tool(s), but MCP server \`${top.srv.serverName}\` (${top.srv.sourcePath}) statically registers ${top.srv.tools.length} tools${missingSummary}.`,
        scope: {
          serverName: top.srv.serverName,
          serverPath: top.srv.sourcePath,
          alternatives: alternatives.length ? alternatives : undefined,
        },
      },
      `mcp-srv|${doc.path}|${top.srv.serverId}`,
    );
  }
}

function checkMcpEnums(doc: ParsedMarkdownDocument, facts: DiscoveredSourceFacts, addFinding: AddFinding): void {
  for (const mention of doc.mcpToolEnumMentions) {
    if (mention.hasHedging) continue;
    const enumFact = facts.mcpToolEnums.find((e) => e.toolName === mention.toolName && e.paramName === mention.paramName);
    if (!enumFact || enumFact.isDynamic) continue;

    const sourceSet = new Set(enumFact.values);
    const docSet = new Set(mention.values);
    const matched = mention.values.filter((v) => sourceSet.has(v));
    if (matched.length < 3) continue;

    const missing = enumFact.values.filter((v) => !docSet.has(v));
    if (!missing.length) continue;

    const sourceLoc = {
      path: enumFact.sourcePath,
      startLine: enumFact.line,
      endLine: Math.max(enumFact.line, enumFact.endLine),
    };
    addFinding(
      {
        ruleId: 'mcp/enum-omission',
        status: 'confirmed',
        docLocation: { path: doc.path, startLine: mention.startLine, endLine: mention.endLine },
        sourceLocation: sourceLoc,
        evidence: mention.raw,
        explanation: `\`${enumFact.toolName}({ ${enumFact.paramName} })\` lists ${matched.length} of ${enumFact.values.length} static enum values in ${enumFact.sourcePath}:L${sourceLoc.startLine}-L${sourceLoc.endLine}, omitting: ${missing.map((v) => `\`${v}\``).join(', ')}.`,
      },
      `mcpenum|${doc.path}|${mention.startLine}|${enumFact.toolName}|${enumFact.paramName}`,
    );
  }
}

export function evaluateAuditRules(docs: ParsedMarkdownDocument[], facts: DiscoveredSourceFacts): AuditFinding[] {
  const findings: AuditFinding[] = [];
  const seen = new Set<string>();
  let seq = 0;
  const addFinding: AddFinding = (finding, dedupKey) => {
    if (seen.has(dedupKey)) return;
    seen.add(dedupKey);
    findings.push({ id: `${finding.ruleId.split('/')[0]!}-${String(++seq).padStart(4, '0')}`, ...finding });
  };

  for (const doc of docs) {
    checkImports(doc, facts, addFinding);
    checkMcpCatalogs(doc, facts, addFinding);
    checkMcpEnums(doc, facts, addFinding);
  }

  return findings;
}
