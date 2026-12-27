/**
 * Lean Markdown fact extractor for the static hint rules (`import/*`, `mcp/catalog-omission`, `mcp/enum-omission`).
 */
import { FENCE_INFO, TABLE_DELIMITER } from '../markdown.js';

export interface ParsedImport {
  path: string;
  line: number;
  specifier: string;
  symbols: string[];
  typeOnlySymbols: string[];
  defaultSymbol: string | null;
  raw: string;
  inMigrationOldColumn?: boolean;
}

export interface ParsedCatalogGroup {
  path: string;
  startLine: number;
  endLine: number;
  label: string;
  prefix: string;
  items: string[];
  raw: string;
}

export interface ParsedMcpToolEnumMention {
  path: string;
  startLine: number;
  endLine: number;
  toolName: string;
  paramName: string;
  values: string[];
  hasHedging: boolean;
  raw: string;
}

export interface ParsedHeadingToolCatalog {
  tools: string[];
  startLine: number;
  endLine: number;
  isExhaustiveClaim: boolean;
  claimLine: number | null;
  claimText: string | null;
  claimedCount: number | null;
}

export interface ParsedMarkdownDocument {
  path: string;
  content: string;
  imports: ParsedImport[];
  catalogGroups: ParsedCatalogGroup[];
  mcpToolEnumMentions: ParsedMcpToolEnumMention[];
  headingToolCatalog: ParsedHeadingToolCatalog | null;
}

const JS_FENCE_LANGS = new Set(['ts', 'tsx', 'typescript', 'js', 'jsx', 'mjs']);
const MIGRATION_OLD_COL_RE =
  /^(?:old|before|deprecated|legacy|removed|previous|v[12](?:\.x)?|don'?t|avoid|wrong|bad|instead)/i;
const FRONTMATTER_CLAIM_RE =
  /\b(?:complete\s+reference(?:\s+for)?\s+all\s+(\d+)\b[^.\n]*?\btools?|\ball\s+(\d+)\s+[A-Za-z0-9_-]*\s*(?:mcp\s+)?tools?\b|\bcomplete\s+(?:mcp\s+)?tool\s+reference\b|\bevery\s+(?:mcp\s+)?tool\b)/i;

function parseImportClause(clause: string): {
  symbols: string[];
  typeOnlySymbols: string[];
  defaultSymbol: string | null;
} {
  const symbols: string[] = [];
  const typeOnlySymbols: string[] = [];
  let defaultSymbol: string | null = null;

  const trimmed = clause.trim();
  const isWholeImportType = /^type\s+/.test(trimmed);
  const withoutType = trimmed.replace(/^type\s+/, '').trim();

  const beforeBrace = withoutType.includes('{')
    ? withoutType.slice(0, withoutType.indexOf('{')).replace(/,\s*$/, '').trim()
    : withoutType;
  if (beforeBrace && !beforeBrace.startsWith('*') && /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(beforeBrace)) {
    defaultSymbol = beforeBrace;
  }

  const braceMatch = withoutType.match(/\{([^}]+)\}/);
  if (braceMatch) {
    for (const part of braceMatch[1]!.split(',')) {
      const p = part.trim();
      if (!p) continue;
      const isItemType = isWholeImportType || /^type\s+/.test(p);
      const cleaned = p
        .replace(/^type\s+/, '')
        .split(/\s+as\s+/)[0]!
        .trim();
      if (cleaned && /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(cleaned)) {
        symbols.push(cleaned);
        if (isItemType) typeOnlySymbols.push(cleaned);
      }
    }
  }
  return { symbols, typeOnlySymbols, defaultSymbol };
}

export function parseMarkdownDocument(path: string, content: string): ParsedMarkdownDocument {
  const lines = content.split(/\r?\n/);
  const imports: ParsedImport[] = [];
  const catalogGroups: ParsedCatalogGroup[] = [];
  const mcpToolEnumMentions: ParsedMcpToolEnumMention[] = [];
  const headingTools: Array<{ name: string; line: number }> = [];

  let frontmatterClaim: { line: number; text: string; claimedCount: number | null } | null = null;
  let bodyStartIdx = 0;
  if (lines[0]?.trim() === '---') {
    const fmEnd = lines.findIndex((l, idx) => idx > 0 && (l.trim() === '---' || l.trim() === '...'));
    if (fmEnd > 0 && fmEnd <= 45) {
      bodyStartIdx = fmEnd + 1;
      for (let f = 1; f < fmEnd; f++) {
        const cm = FRONTMATTER_CLAIM_RE.exec(lines[f] ?? '');
        if (cm && !frontmatterClaim) {
          const countStr = cm[1] ?? cm[2];
          frontmatterClaim = {
            line: f + 1,
            text: cm[0]!,
            claimedCount: countStr ? Number(countStr) : null,
          };
        }
      }
    }
  }

  let openFence: { char: string; len: number; lang: string } | null = null;
  let pendingImportLines: string[] = [];
  let pendingImportStartLine = 0;
  let tableHeaders: string[] = [];

  for (let i = bodyStartIdx; i < lines.length; i++) {
    const lineNum = i + 1;
    const line = lines[i]!;

    const fm = FENCE_INFO.exec(line);
    if (fm) {
      const marker = fm[1]!;
      const info = fm[2]!.trim();
      if (!openFence) {
        openFence = { char: marker[0]!, len: marker.length, lang: (info.split(/\s+/, 1)[0] ?? '').toLowerCase() };
        pendingImportLines = [];
        continue;
      }
      if (marker[0] === openFence.char && marker.length >= openFence.len && !info) {
        openFence = null;
        pendingImportLines = [];
        continue;
      }
    }

    if (openFence) {
      if (!JS_FENCE_LANGS.has(openFence.lang)) continue;
      if (pendingImportLines.length > 0) {
        pendingImportLines.push(line);
        const joined = pendingImportLines.join(' ');
        const multiIm = joined.match(/^\s*import\s+(.+?)\s+from\s+['"]([^'"]+)['"]/);
        if (multiIm) {
          imports.push({
            path,
            line: pendingImportStartLine,
            specifier: multiIm[2]!.trim(),
            ...parseImportClause(multiIm[1]!),
            raw: joined.trim(),
          });
          pendingImportLines = [];
        } else if (pendingImportLines.length > 20 || /;/.test(line)) {
          pendingImportLines = [];
        }
      } else {
        const im = line.match(/^\s*import\s+(.+?)\s+from\s+['"]([^'"]+)['"]/);
        if (im) {
          imports.push({
            path,
            line: lineNum,
            specifier: im[2]!.trim(),
            ...parseImportClause(im[1]!),
            raw: line.trim(),
          });
        } else if (/^\s*import\s+(?:type\s+)?(?:\w+\s*,\s*)?\{[^}]*$/.test(line)) {
          pendingImportLines = [line];
          pendingImportStartLine = lineNum;
        } else {
          const sideEffectIm = line.match(/^\s*import\s+['"]([^'"]+)['"]/);
          if (sideEffectIm) {
            imports.push({
              path,
              line: lineNum,
              specifier: sideEffectIm[1]!.trim(),
              symbols: [],
              typeOnlySymbols: [],
              defaultSymbol: null,
              raw: line.trim(),
            });
          }
        }
      }
      continue;
    }

    // Track headings (`## 1. \`tool_name\``) and table headers (to suppress migration "Old" columns)
    const headingMatch = line.match(/^\s*#{1,6}\s+(.+)$/);
    if (headingMatch) {
      tableHeaders = [];
      const hToolMatch = headingMatch[1]!.trim().match(/^(?:\d+\.\s*)?`([a-z][a-z0-9]*_[a-z0-9_]+)`/);
      if (hToolMatch) headingTools.push({ name: hToolMatch[1]!, line: lineNum });
    } else if (!line.includes('|')) {
      tableHeaders = [];
    } else if (tableHeaders.length === 0 && i + 1 < lines.length && TABLE_DELIMITER.test(lines[i + 1]!)) {
      tableHeaders = line
        .trim()
        .replace(/^\||\|$/g, '')
        .split('|')
        .map((c) => c.trim());
    }

    // 1. Inline imports in prose or tables
    const inlineImpRe = /`import\s+([^`]+?)\s+from\s+['"]([^'"]+)['"]`/g;
    const isTable = line.includes('|');
    for (const m of line.matchAll(inlineImpRe)) {
      let inMigrationOldColumn = false;
      if (isTable && tableHeaders.length > 0 && m.index !== undefined) {
        const beforeMatch = line.slice(0, m.index);
        const leadingPipe = line.trimStart().startsWith('|');
        const pipesBefore = (beforeMatch.match(/\|/g) || []).length;
        const colIdx = leadingPipe ? Math.max(0, pipesBefore - 1) : pipesBefore;
        const colHeader = tableHeaders[colIdx];
        if (colHeader && MIGRATION_OLD_COL_RE.test(colHeader.trim())) inMigrationOldColumn = true;
      }
      imports.push({
        path,
        line: lineNum,
        specifier: m[2]!.trim(),
        ...parseImportClause(m[1]!),
        raw: m[0]!.slice(1, -1),
        inMigrationOldColumn,
      });
    }

    // 2. Catalog paragraphs of backticked snake_case MCP tool names: `**Models** — \`model_info\`, ...`
    const catStart = line.match(/^\*\*([^*]{2,40})\*\*\s*[—–:-]\s*(.+)$/);
    if (catStart) {
      const paraLines = [line];
      let j = i + 1;
      while (j < lines.length && lines[j]!.trim() !== '' && !/^\*\*|^#{1,6}\s|^```/.test(lines[j]!)) {
        paraLines.push(lines[j]!);
        j++;
      }
      const joined = paraLines.join(' ');
      const items = [...joined.matchAll(/`([a-z][a-z0-9]*_[a-z0-9_]+)`/g)].map((m) => m[1]!);
      if (items.length >= 4) {
        const prefixCounts = new Map<string, number>();
        for (const it of items) {
          const pfx = `${it.split('_')[0]}_`;
          prefixCounts.set(pfx, (prefixCounts.get(pfx) ?? 0) + 1);
        }
        let bestPrefix = '';
        let bestCount = 0;
        for (const [pfx, cnt] of prefixCounts.entries()) {
          if (cnt > bestCount) {
            bestPrefix = pfx;
            bestCount = cnt;
          }
        }
        if (bestCount >= 4 && bestCount / items.length >= 0.7) {
          catalogGroups.push({
            path,
            startLine: lineNum,
            endLine: lineNum + paraLines.length - 1,
            label: catStart[1]!.trim(),
            prefix: bestPrefix,
            items: [...new Set(items)],
            raw: joined.slice(0, 300),
          });
        }
      }
    }

    // 3. MCP tool parameter enum lists: `- \`tool_name({ param })\` — ... \`val1\`, \`val2\`, \`val3\`.`
    const toolEnumStart = line.match(
      /^\s*[-*]\s+`([a-z][a-z0-9]*_[a-z0-9_]+)\(\{\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\}\)`\s*[—–:-]\s*(.+)$/,
    );
    if (toolEnumStart) {
      const bulletLines = [line];
      let j = i + 1;
      while (j < lines.length && lines[j]!.trim() !== '' && !/^\s*[-*]\s|^#{1,6}\s|^```/.test(lines[j]!)) {
        bulletLines.push(lines[j]!);
        j++;
      }
      const joined = bulletLines.join(' ');
      const afterDash = joined.slice(joined.indexOf(toolEnumStart[3]!));
      const vals = [...afterDash.matchAll(/`([a-z][a-z0-9_-]*)`/g)].map((m) => m[1]!);
      if (vals.length >= 2) {
        const hasHedging = /\b(?:e\.g\.|for example|such as|etc\.|including|among others)\b|\.\.\.|…/i.test(afterDash);
        mcpToolEnumMentions.push({
          path,
          startLine: lineNum,
          endLine: lineNum + bulletLines.length - 1,
          toolName: toolEnumStart[1]!,
          paramName: toolEnumStart[2]!,
          values: [...new Set(vals)],
          hasHedging,
          raw: joined.trim().slice(0, 300),
        });
      }
    }
  }

  const headingToolCatalog: ParsedHeadingToolCatalog | null =
    headingTools.length >= 3
      ? {
          tools: [...new Set(headingTools.map((h) => h.name))],
          startLine: headingTools[0]!.line,
          endLine: headingTools[headingTools.length - 1]!.line,
          isExhaustiveClaim: frontmatterClaim !== null,
          claimLine: frontmatterClaim?.line ?? null,
          claimText: frontmatterClaim?.text ?? null,
          claimedCount: frontmatterClaim?.claimedCount ?? null,
        }
      : null;

  return {
    path,
    content,
    imports,
    catalogGroups,
    mcpToolEnumMentions,
    headingToolCatalog,
  };
}
