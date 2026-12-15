export interface ParsedLink {
  path: string;
  line: number;
  label: string;
  target: string;
  raw: string;
}

export interface ParsedShellCommand {
  path: string;
  startLine: number;
  endLine: number;
  raw: string;
  normalized: string;
  executable: string;
  npxPackage: string | null;
  subcommands: string[];
  flags: Array<{ name: string; value: string | null }>;
  positionals: string[];
  hasEllipsisPlaceholder: boolean;
  isSynopsis?: boolean;
  inlineComment: string | null;
  precedingComment: string | null;
}

export interface ParsedImport {
  path: string;
  line: number;
  specifier: string;
  symbols: string[];
  typeOnlySymbols: string[];
  defaultSymbol: string | null;
  raw: string;
  inTable: boolean;
  sectionHeading?: string;
  tableColumnHeader?: string;
  inMigrationOldColumn?: boolean;
}

export interface ParsedCodeBlock {
  path: string;
  lang: string;
  startLine: number; // 1-based line number of first code line inside fence
  endLine: number;
  content: string;
}

export interface ParsedReturnComment {
  path: string;
  line: number;
  functionName: string;
  documentedKeys: string[];
  raw: string;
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

export interface ParsedRepoPathMention {
  path: string;
  line: number;
  mentionedPath: string;
  raw: string;
}

export interface ParsedNumericBoundMention {
  path: string;
  line: number;
  identifier: string;
  constraintText: string;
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
  originalLines?: string[];
  docPrefix?: string;
  docSuffix?: string;
}

export interface ParsedMcpToolInvocation {
  path: string;
  line: number;
  toolName: string;
  args: Array<{ key: string; stringValue: string | null }>;
  hasEllipsis: boolean;
  raw: string;
}

export interface ParsedFrontmatterClaim {
  line: number;
  text: string;
  claimedCount: number | null;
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
  links: ParsedLink[];
  shellCommands: ParsedShellCommand[];
  imports: ParsedImport[];
  codeBlocks: ParsedCodeBlock[];
  returnComments: ParsedReturnComment[];
  catalogGroups: ParsedCatalogGroup[];
  repoPathMentions: ParsedRepoPathMention[];
  numericBoundMentions: ParsedNumericBoundMention[];
  mcpToolEnumMentions: ParsedMcpToolEnumMention[];
  mcpToolInvocations: ParsedMcpToolInvocation[];
  frontmatterClaims?: ParsedFrontmatterClaim[];
  headingToolCatalog?: ParsedHeadingToolCatalog | null;
}

export function stripInlineCodeSpans(line: string): string {
  // Replace inline code spans (`...`, ``...``, etc.) with spaces so link regex never matches code examples
  return line.replace(/(`+)[^`]*?\1/g, (m) => ' '.repeat(m.length));
}

function tokenizeShell(cmd: string): string[] {
  const tokens: string[] = [];
  let cur = '';
  let quote: '"' | "'" | null = null;

  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i]!;
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        cur += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (cur.length > 0) {
        tokens.push(cur);
        cur = '';
      }
      continue;
    }
    cur += ch;
  }
  if (cur.length > 0) tokens.push(cur);
  return tokens;
}

function splitTopLevelPipes(cmd: string): string[] {
  const parts: string[] = [];
  let cur = '';
  let quote: '"' | "'" | null = null;
  let bracketDepth = 0;
  let angleDepth = 0;
  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i]!;
    if (quote) {
      if (ch === quote) quote = null;
      cur += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      cur += ch;
      continue;
    }
    if (ch === '[') bracketDepth++;
    else if (ch === ']' && bracketDepth > 0) bracketDepth--;
    else if (ch === '<') angleDepth++;
    else if (ch === '>' && angleDepth > 0) angleDepth--;

    if (
      ch === '|' &&
      bracketDepth === 0 &&
      angleDepth === 0 &&
      cmd[i + 1] !== '|' &&
      cmd[i - 1] !== '|'
    ) {
      parts.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

function stripTrailingShellComment(line: string): { code: string; comment: string | null } {
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '#' && (i === 0 || /\s/.test(line[i - 1]!))) {
      return { code: line.slice(0, i).trim(), comment: line.slice(i + 1).trim() };
    }
  }
  return { code: line.trim(), comment: null };
}

function isEllipsisOrPlaceholderToken(tok: string): boolean {
  return tok.includes('...') || tok.includes('…') || /^\[.*\]$/.test(tok);
}

function parseSingleShellSegment(
  path: string,
  startLine: number,
  endLine: number,
  raw: string,
  segment: string,
  inlineComment: string | null,
  precedingComment: string | null,
): ParsedShellCommand | null {
  const isSynopsis = /\[-[a-zA-Z0-9-]/.test(segment) || /<[^>]+>/.test(segment);
  const tokens = tokenizeShell(segment);
  if (tokens.length === 0) return null;

  const first = tokens[0]!;
  if (
    /^(echo|cat|cd|export|set|unset|if|then|fi|for|do|done|rm|mkdir|cp|mv|ls|curl|open|claude|gh|ogrinfo|jq|git|npm|pnpm|yarn|bun|node)$/i.test(
      first,
    )
  ) {
    return null;
  }

  let executable = first;
  let npxPackage: string | null = null;
  let idx = 1;

  if (first === 'npx') {
    while (idx < tokens.length && tokens[idx]!.startsWith('-')) idx++;
    if (idx >= tokens.length) return null;
    npxPackage = tokens[idx]!;
    executable = npxPackage;
    idx++;
  }

  const subcommands: string[] = [];
  const flags: Array<{ name: string; value: string | null }> = [];
  const positionals: string[] = [];
  let hasEllipsisPlaceholder = false;

  while (idx < tokens.length) {
    const tok = tokens[idx]!;
    if (tok === '>' || tok === '>>' || tok === '2>&1') {
      idx += 2;
      continue;
    }
    if (isEllipsisOrPlaceholderToken(tok)) {
      hasEllipsisPlaceholder = true;
      // Consume trailing placeholder phrase tokens like `...other flags...`
      if (tok.startsWith('...') && !tok.endsWith('...') && idx + 1 < tokens.length && tokens[idx + 1]!.endsWith('...')) {
        idx += 2;
        continue;
      }
      idx++;
      continue;
    }
    if (tok.startsWith('-')) {
      const eq = tok.indexOf('=');
      if (eq !== -1) {
        flags.push({ name: tok.slice(0, eq), value: tok.slice(eq + 1) });
      } else {
        const next = tokens[idx + 1];
        if (
          next &&
          !isEllipsisOrPlaceholderToken(next) &&
          (!next.startsWith('-') || /^-\d/.test(next)) &&
          next !== '>' &&
          next !== '>>'
        ) {
          flags.push({ name: tok, value: next });
          idx++;
        } else {
          flags.push({ name: tok, value: null });
        }
      }
      idx++;
      continue;
    }

    if (
      flags.length === 0 &&
      positionals.length === 0 &&
      subcommands.length < 2 &&
      /^[a-z][a-z0-9-]*$/.test(tok) &&
      !tok.includes('.') &&
      !tok.includes('/') &&
      !tok.includes(':')
    ) {
      subcommands.push(tok);
    } else {
      positionals.push(tok);
    }
    idx++;
  }

  return {
    path,
    startLine,
    endLine,
    raw,
    normalized: segment,
    executable,
    npxPackage,
    subcommands,
    flags,
    positionals,
    hasEllipsisPlaceholder,
    isSynopsis,
    inlineComment,
    precedingComment,
  };
}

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

  // Check default import before `{` or alone (`import Foo from 'pkg'`, not `import * as ns`)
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

function parseInlineMcpCallArgs(inner: string): {
  args: Array<{ key: string; stringValue: string | null }>;
  hasEllipsis: boolean;
} {
  const hasEllipsis = /\.\.\.|…/.test(inner);
  const args: Array<{ key: string; stringValue: string | null }> = [];
  // Split top-level comma entries (respecting nested braces/brackets/strings)
  let depth = 0;
  let quote: '"' | "'" | null = null;
  let buf = '';
  const parts: string[] = [];

  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i]!;
    if (quote) {
      if (ch === quote && inner[i - 1] !== '\\') quote = null;
      buf += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      buf += ch;
      continue;
    }
    if (ch === '{' || ch === '[' || ch === '(') depth++;
    else if (ch === '}' || ch === ']' || ch === ')') depth--;
    else if (ch === ',' && depth === 0) {
      if (buf.trim()) parts.push(buf.trim());
      buf = '';
      continue;
    }
    buf += ch;
  }
  if (buf.trim()) parts.push(buf.trim());

  for (const part of parts) {
    if (part === '...' || part === '…' || part.includes('|')) continue;
    const kv = part.match(/^['"]?([A-Za-z_][A-Za-z0-9_]*)['"]?\s*(?::\s*(.+))?$/);
    if (!kv) continue;
    const key = kv[1]!;
    const rawVal = kv[2]?.trim() ?? null;
    let stringValue: string | null = null;
    if (rawVal) {
      const strM = rawVal.match(/^['"]([^'"]+)['"]$/);
      if (strM) stringValue = strM[1]!;
    }
    args.push({ key, stringValue });
  }
  return { args, hasEllipsis };
}

export function parseMarkdownDocument(path: string, content: string): ParsedMarkdownDocument {
  const lines = content.split('\n');
  const links: ParsedLink[] = [];
  const shellCommands: ParsedShellCommand[] = [];
  const imports: ParsedImport[] = [];
  const codeBlocks: ParsedCodeBlock[] = [];
  const returnComments: ParsedReturnComment[] = [];
  const catalogGroups: ParsedCatalogGroup[] = [];
  const repoPathMentions: ParsedRepoPathMention[] = [];
  const numericBoundMentions: ParsedNumericBoundMention[] = [];
  const mcpToolEnumMentions: ParsedMcpToolEnumMention[] = [];
  const mcpToolInvocations: ParsedMcpToolInvocation[] = [];

  let inFence = false;
  let fenceLang = '';
  let fenceMarkerChar = '';
  let fenceMarkerLen = 0;
  let fenceStartLine = 0;
  let fenceLines: string[] = [];

  let shellRawLines: string[] = [];
  let shellStartLine = 0;
  let precedingShellComment: string | null = null;
  let lastCallFn: { name: string; line: number } | null = null;
  let pendingImportLines: string[] = [];
  let pendingImportStartLine = 0;

  const flushShell = (endLine: number) => {
    if (shellRawLines.length === 0) return;
    const raw = shellRawLines.join('\n').trim();
    const startLine = shellStartLine;
    shellRawLines = [];
    if (!raw || raw.startsWith('#')) return;

    const singleLine = raw.replace(/\\\s*\n\s*/g, ' ');
    const { code, comment } = stripTrailingShellComment(singleLine);
    if (!code) return;

    for (const seg of splitTopLevelPipes(code)) {
      const parsed = parseSingleShellSegment(
        path,
        startLine,
        endLine,
        raw,
        seg,
        comment,
        precedingShellComment,
      );
      if (parsed) shellCommands.push(parsed);
    }
    precedingShellComment = null;
  };

  let currentHeading = '';
  let tableHeaders: string[] = [];
  const frontmatterClaims: ParsedFrontmatterClaim[] = [];
  const headingTools: Array<{ name: string; line: number }> = [];

  // Extract YAML frontmatter completeness claims (lines 1..40)
  let bodyStartIdx = 0;
  if (lines[0]?.trim() === '---') {
    const fmEnd = lines.findIndex((l, idx) => idx > 0 && l.trim() === '---');
    if (fmEnd > 0 && fmEnd <= 45) {
      bodyStartIdx = fmEnd + 1;
      for (let f = 1; f < fmEnd; f++) {
        const fl = lines[f] ?? '';
        const claimRe = /\b(?:complete\s+reference(?:\s+for)?\s+all\s+(\d+)\b[^.\n]*?\btools?|\ball\s+(\d+)\s+[A-Za-z0-9_-]*\s*(?:mcp\s+)?tools?\b|\bcomplete\s+(?:mcp\s+)?tool\s+reference\b|\bevery\s+(?:mcp\s+)?tool\b)/i;
        const cm = claimRe.exec(fl);
        if (cm) {
          const countStr = cm[1] ?? cm[2];
          frontmatterClaims.push({
            line: f + 1,
            text: cm[0]!,
            claimedCount: countStr ? Number(countStr) : null,
            raw: fl.trim(),
          });
        }
      }
    }
  }

  for (let i = bodyStartIdx; i < lines.length; i++) {
    const lineNum = i + 1;
    const line = lines[i]!;

    const fm = line.match(/^\s*(`{3,}|~{3,})\s*([a-zA-Z0-9_-]*)/);
    if (fm) {
      const marker = fm[1]!;
      if (!inFence) {
        inFence = true;
        fenceLang = (fm[2] ?? '').toLowerCase();
        fenceMarkerChar = marker[0]!;
        fenceMarkerLen = marker.length;
        fenceStartLine = lineNum + 1;
        fenceLines = [];
        precedingShellComment = null;
        lastCallFn = null;
        pendingImportLines = [];
        continue;
      } else if (marker[0] === fenceMarkerChar && marker.length >= fenceMarkerLen) {
        flushShell(lineNum - 1);
        if (['ts', 'tsx', 'typescript', 'js', 'jsx', 'mjs'].includes(fenceLang) && fenceLines.length > 0) {
          codeBlocks.push({
            path,
            lang: fenceLang === 'typescript' ? 'ts' : fenceLang,
            startLine: fenceStartLine,
            endLine: lineNum - 1,
            content: fenceLines.join('\n'),
          });
        }
        inFence = false;
        fenceLang = '';
        fenceLines = [];
        precedingShellComment = null;
        lastCallFn = null;
        pendingImportLines = [];
        continue;
      }
    }

    if (inFence) {
      fenceLines.push(line);
      if (fenceLang === 'bash' || fenceLang === 'sh' || fenceLang === 'shell' || fenceLang === '') {
        const trimmed = line.trim();
        if (!trimmed) {
          flushShell(lineNum - 1);
          precedingShellComment = null;
          continue;
        }
        if (trimmed.startsWith('#')) {
          flushShell(lineNum - 1);
          precedingShellComment = trimmed.replace(/^#\s*/, '').trim();
          continue;
        }
        if (shellRawLines.length === 0) shellStartLine = lineNum;
        shellRawLines.push(line);
        if (!trimmed.endsWith('\\')) {
          flushShell(lineNum);
        }
      } else if (['ts', 'tsx', 'typescript', 'js', 'jsx', 'mjs'].includes(fenceLang)) {
        if (pendingImportLines.length > 0) {
          pendingImportLines.push(line);
          const joined = pendingImportLines.join(' ');
          const multiIm = joined.match(/^\s*import\s+(.+?)\s+from\s+['"]([^'"]+)['"]/);
          if (multiIm) {
            const parsedClause = parseImportClause(multiIm[1]!);
            imports.push({
              path,
              line: pendingImportStartLine,
              specifier: multiIm[2]!.trim(),
              ...parsedClause,
              raw: joined.trim(),
              inTable: false,
            });
            pendingImportLines = [];
          } else if (pendingImportLines.length > 20 || /;/.test(line)) {
            pendingImportLines = [];
          }
        } else {
          const im = line.match(/^\s*import\s+(.+?)\s+from\s+['"]([^'"]+)['"]/);
          if (im) {
            const parsedClause = parseImportClause(im[1]!);
            imports.push({
              path,
              line: lineNum,
              specifier: im[2]!.trim(),
              ...parsedClause,
              raw: line.trim(),
              inTable: false,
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
                inTable: false,
              });
            }
          }
        }

        const callMatch = line.match(/\b(?:const|let|var)\s+[A-Za-z_$][A-Za-z0-9_$]*\s*=\s*(?:await\s+)?([A-Za-z_$][A-Za-z0-9_$]*)\s*\(/);
        if (callMatch) {
          lastCallFn = { name: callMatch[1]!, line: lineNum };
        }

        const retMatch = line.match(/^\s*\/\/\s*(?:=>\s*|returns?\s+)?\{([^}]+)\}/);
        if (retMatch && lastCallFn && lineNum - lastCallFn.line <= 2) {
          const inner = retMatch[1]!;
          const keys: string[] = [];
          let depth = 0;
          let buf = '';
          for (let c = 0; c < inner.length; c++) {
            const ch = inner[c]!;
            if (ch === '{' || ch === '[') depth++;
            else if (ch === '}' || ch === ']') depth--;
            else if (ch === ',' && depth === 0) {
              const km = buf.trim().match(/^['"]?([A-Za-z_$][A-Za-z0-9_$]*)['"]?(?:\s*:|$)/);
              if (km) keys.push(km[1]!);
              buf = '';
              continue;
            }
            buf += ch;
          }
          if (buf.trim()) {
            const km = buf.trim().match(/^['"]?([A-Za-z_$][A-Za-z0-9_$]*)['"]?(?:\s*:|$)/);
            if (km) keys.push(km[1]!);
          }
          if (keys.length >= 2) {
            returnComments.push({
              path,
              line: lineNum,
              functionName: lastCallFn.name,
              documentedKeys: keys,
              raw: line.trim(),
            });
          }
        }
      }
      continue;
    }

    // Outside code fences:
    // Track current Markdown heading and numbered/backticked tool headings (e.g. `## 1. \`tool_name\``)
    const headingMatch = line.match(/^\s*#{1,6}\s+(.+)$/);
    if (headingMatch) {
      currentHeading = headingMatch[1]!.trim();
      tableHeaders = [];
      const hToolMatch = currentHeading.match(/^(?:\d+\.\s*)?`([a-z][a-z0-9]*_[a-z0-9_]+)`/);
      if (hToolMatch) {
        headingTools.push({ name: hToolMatch[1]!, line: lineNum });
      }
    } else if (!line.includes('|')) {
      tableHeaders = [];
    } else if (
      tableHeaders.length === 0 &&
      i + 1 < lines.length &&
      /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(lines[i + 1]!)
    ) {
      tableHeaders = line
        .trim()
        .replace(/^\||\|$/g, '')
        .split('|')
        .map((c) => c.trim());
    }

    // 1. Markdown links — strip inline code spans first so `` `[text](url)` `` is NEVER parsed as a link!
    const lineNoCode = stripInlineCodeSpans(line);
    const linkRe = /\[([^\]]+)\]\(([^)\s]+)\)/g;
    for (const m of lineNoCode.matchAll(linkRe)) {
      const target = m[2]!.trim();
      if (/^(?:https?:\/\/|mailto:|#)/i.test(target)) continue;
      links.push({
        path,
        line: lineNum,
        label: m[1]!,
        target: target.split('#')[0]!.split('?')[0]!,
        raw: m[0]!,
      });
    }

    // 2. Inline imports (including table cells, preserving section heading and migration column context)
    const inlineImpRe = /`import\s+([^`]+?)\s+from\s+['"]([^'"]+)['"]`/g;
    const isTable = line.includes('|');
    const MIGRATION_OLD_COL_RE =
      /^(?:old|before|deprecated|legacy|removed|previous|v[12](?:\.x)?|don'?t|avoid|wrong|bad|instead)/i;
    for (const m of line.matchAll(inlineImpRe)) {
      const parsedClause = parseImportClause(m[1]!);
      let tableColumnHeader: string | undefined;
      let inMigrationOldColumn = false;
      if (isTable && tableHeaders.length > 0 && m.index !== undefined) {
        const beforeMatch = line.slice(0, m.index);
        const rawTrim = line.trimStart();
        const leadingPipe = rawTrim.startsWith('|');
        const pipesBefore = (beforeMatch.match(/\|/g) || []).length;
        const colIdx = leadingPipe ? Math.max(0, pipesBefore - 1) : pipesBefore;
        tableColumnHeader = tableHeaders[colIdx];
        if (tableColumnHeader && MIGRATION_OLD_COL_RE.test(tableColumnHeader.trim())) {
          inMigrationOldColumn = true;
        }
      }
      imports.push({
        path,
        line: lineNum,
        specifier: m[2]!.trim(),
        ...parsedClause,
        raw: m[0]!.slice(1, -1),
        inTable: isTable,
        sectionHeading: currentHeading || undefined,
        tableColumnHeader,
        inMigrationOldColumn,
      });
    }

    // 3. Explicit repository directory/file path mentions in prose
    const repoPathRe = /`((?:apps|packages|libs|src|docs)\/[A-Za-z0-9_./-]{4,})`/g;
    for (const m of line.matchAll(repoPathRe)) {
      const mp = m[1]!.replace(/\/$/, '');
      if (mp.includes('*') || mp.includes('<') || mp.includes('...')) continue;
      repoPathMentions.push({
        path,
        line: lineNum,
        mentionedPath: mp,
        raw: line.trim(),
      });
    }

    // 4. Numeric bound rules in prose
    const boundRe = /`([A-Za-z_][A-Za-z0-9_]*)`\s+(?:must be|finite and|is)?\s*`?(>=?\s*\d+(?:\.\d+)?|<=?\s*\d+(?:\.\d+)?)`?/g;
    for (const m of line.matchAll(boundRe)) {
      numericBoundMentions.push({
        path,
        line: lineNum,
        identifier: m[1]!,
        constraintText: m[2]!.trim(),
        raw: line.trim(),
      });
    }

    // 5. Catalog paragraphs of backticked snake_case tool names: `**Models** — \`model_info\`, ...`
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

    // 6. MCP tool parameter enum lists: `- \`tool_name({ param })\` — ... \`val1\`, \`val2\`, \`val3\`.`
    const toolEnumStart = line.match(
      /^\s*[-*]\s+`([a-z][a-z0-9]*_[a-z0-9_]+)\(\{\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\}\)`\s*[—–:-]\s*(.+)$/,
    );
    if (toolEnumStart) {
      const bulletLines = [line];
      let j = i + 1;
      while (
        j < lines.length &&
        lines[j]!.trim() !== '' &&
        !/^\s*[-*]\s|^#{1,6}\s|^```/.test(lines[j]!)
      ) {
        bulletLines.push(lines[j]!);
        j++;
      }
      const joined = bulletLines.join(' ');
      const dashOffset = joined.indexOf(toolEnumStart[3]!);
      const afterDash = joined.slice(dashOffset);
      const valMatches = [...afterDash.matchAll(/`([a-z][a-z0-9_-]*)`/g)];
      const vals = valMatches.map((m) => m[1]!);
      if (vals.length >= 2) {
        const hasHedging = /\b(?:e\.g\.|for example|such as|etc\.|including|among others)\b|\.\.\.|…/i.test(
          afterDash,
        );
        const firstMatch = valMatches[0]!;
        const lastMatch = valMatches[valMatches.length - 1]!;
        const docPrefix =
          firstMatch.index !== undefined
            ? joined.slice(0, dashOffset + firstMatch.index)
            : undefined;
        const docSuffix =
          lastMatch.index !== undefined
            ? afterDash.slice(lastMatch.index + lastMatch[0]!.length)
            : undefined;
        mcpToolEnumMentions.push({
          path,
          startLine: lineNum,
          endLine: lineNum + bulletLines.length - 1,
          toolName: toolEnumStart[1]!,
          paramName: toolEnumStart[2]!,
          values: [...new Set(vals)],
          hasHedging,
          raw: joined.trim().slice(0, 300),
          originalLines: bulletLines,
          docPrefix,
          docSuffix,
        });
      }
    }

    // 7. Concrete inline MCP tool invocations: `` `tool_name({ key: "value", ... })` ``
    const invRe = /`([a-z][a-z0-9]*_[a-z0-9_]+)\(\s*\{([^}`]+)\}\s*\)`/g;
    for (const m of line.matchAll(invRe)) {
      const inner = m[2]!.trim();
      // Only treat as a concrete invocation if at least one key: value pair exists (skip signature-only `{ param }`)
      if (!inner.includes(':')) continue;
      const parsed = parseInlineMcpCallArgs(inner);
      if (parsed.args.length > 0) {
        mcpToolInvocations.push({
          path,
          line: lineNum,
          toolName: m[1]!,
          args: parsed.args,
          hasEllipsis: parsed.hasEllipsis,
          raw: m[0]!,
        });
      }
    }
  }

  flushShell(lines.length);
  const headingToolCatalog: ParsedHeadingToolCatalog | null =
    headingTools.length >= 3
      ? {
          tools: [...new Set(headingTools.map((h) => h.name))],
          startLine: headingTools[0]!.line,
          endLine: headingTools[headingTools.length - 1]!.line,
          isExhaustiveClaim: frontmatterClaims.length > 0,
          claimLine: frontmatterClaims[0]?.line ?? null,
          claimText: frontmatterClaims[0]?.text ?? null,
          claimedCount: frontmatterClaims[0]?.claimedCount ?? null,
        }
      : null;

  return {
    path,
    content,
    links,
    shellCommands,
    imports,
    codeBlocks,
    returnComments,
    catalogGroups,
    repoPathMentions,
    numericBoundMentions,
    mcpToolEnumMentions,
    mcpToolInvocations,
    frontmatterClaims,
    headingToolCatalog,
  };
}
