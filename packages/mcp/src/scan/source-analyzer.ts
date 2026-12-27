/**
 * Lean static JS/TS AST + `package.json` source analyzer for `audit_start` hints:
 * resolves package exports/subpath re-exports and static MCP server/tool/enum definitions.
 */
import { dirname, posix } from 'node:path';
import ts from 'typescript';
import { normalizeRelPath, type RepoReader } from './repo-reader.js';
import type {
  DiscoveredSourceFacts,
  McpServerInventory,
  McpToolEnumFact,
  McpToolFact,
  PackageManifestFact,
  SkippedFile,
  SourceLocation,
  SubpathExportResolution,
} from './types.js';

const DEFAULT_MAX_SOURCE_FILES = 1200;
const DEFAULT_MAX_SOURCE_BYTES = 512 * 1024;
const SOURCE_EXTS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'];

interface FileReExport {
  specifier: string;
  wildcard: boolean;
  isTypeOnly: boolean;
  line: number;
}

const lineOf = (sf: ts.SourceFile, pos: number) => sf.getLineAndCharacterOfPosition(pos).line + 1;

function isTestOrFixtureFile(relPath: string): boolean {
  return (
    /(?:^|\/)(?:__tests__|__fixtures__|test|tests|e2e|fixtures|mocks|bench|benchmarks|cypress)\//.test(relPath) ||
    /\.(?:test|spec|cy|d)\.[cm]?[jt]sx?$/.test(relPath)
  );
}

const isSourceCodeFile = (relPath: string) => /\.[cm]?[jt]sx?$/.test(relPath) && !isTestOrFixtureFile(relPath);

function unwrapExpr(node: ts.Expression | undefined): ts.Expression | undefined {
  let cur = node;
  while (cur && (ts.isAsExpression(cur) || ts.isSatisfiesExpression(cur) || ts.isParenthesizedExpression(cur))) {
    cur = cur.expression;
  }
  return cur;
}

function extractStringLiteral(node: ts.Expression | undefined): string | null {
  const u = unwrapExpr(node);
  return u && (ts.isStringLiteral(u) || ts.isNoSubstitutionTemplateLiteral(u)) ? u.text : null;
}

function extractObjectProp(obj: ts.ObjectLiteralExpression, key: string): ts.Expression | undefined {
  for (const prop of obj.properties) {
    if (!ts.isPropertyAssignment(prop)) continue;
    const name = ts.isIdentifier(prop.name)
      ? prop.name.text
      : ts.isStringLiteral(prop.name)
        ? prop.name.text
        : null;
    if (name === key) return prop.initializer;
  }
  return undefined;
}

function collectExportTargetStrings(val: unknown): string[] {
  if (typeof val === 'string') return [val];
  if (Array.isArray(val)) return val.flatMap(collectExportTargetStrings);
  if (val && typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    const orderedKeys = ['source', 'bun', 'import', 'module', 'default', 'node', 'browser', 'require', 'types', ...Object.keys(obj)];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const k of orderedKeys) {
      if (seen.has(k) || !(k in obj)) continue;
      seen.add(k);
      out.push(...collectExportTargetStrings(obj[k]));
    }
    return out;
  }
  return [];
}

function extractExportsMap(exportsField: unknown): { subpaths: string[]; targets: Record<string, string[]> } {
  if (!exportsField) return { subpaths: [], targets: {} };
  if (typeof exportsField === 'string') return { subpaths: ['.'], targets: { '.': [exportsField] } };
  if (typeof exportsField === 'object' && !Array.isArray(exportsField)) {
    const obj = exportsField as Record<string, unknown>;
    const keys = Object.keys(obj);
    if (keys.some((k) => k.startsWith('.'))) {
      const subpaths: string[] = [];
      const targets: Record<string, string[]> = {};
      for (const k of keys) {
        if (!k.startsWith('.')) continue;
        subpaths.push(k);
        targets[k] = collectExportTargetStrings(obj[k]);
      }
      return { subpaths, targets };
    }
    return { subpaths: ['.'], targets: { '.': collectExportTargetStrings(obj) } };
  }
  return { subpaths: [], targets: {} };
}

export function resolveCandidateFileInRepo(baseDir: string, spec: string, fileSet: Set<string>): string | null {
  const cleanSpec = spec.replace(/^\.\//, '');
  const joined = baseDir ? posix.normalize(posix.join(baseDir, cleanSpec)) : posix.normalize(cleanSpec);
  if (fileSet.has(joined)) return joined;

  const strippedExt = joined.replace(/(?:\.d\.[cm]?ts|\.(?:umd|esm|cjs|mjs)?\.[cm]?js|\.[cm]?[jt]sx?)$/, '');
  const candidates: string[] = [];
  const pushVariants = (stem: string) => {
    for (const ext of SOURCE_EXTS) candidates.push(`${stem}${ext}`);
    for (const ext of ['.ts', '.tsx', '.mts', '.js', '.jsx', '.mjs']) candidates.push(`${stem}/index${ext}`);
  };
  pushVariants(strippedExt);

  const relToPkg = baseDir && joined.startsWith(`${baseDir}/`) ? joined.slice(baseDir.length + 1) : joined;
  const relStem = relToPkg.replace(/(?:\.d\.[cm]?ts|\.(?:umd|esm|cjs|mjs)?\.[cm]?js|\.[cm]?[jt]sx?)$/, '');
  const noBuildPrefix = relStem.replace(/^(?:dist|dist-types|build|out|esm|cjs)\//, '');
  const prefix = baseDir ? `${baseDir}/` : '';

  pushVariants(`${prefix}src/${noBuildPrefix}`);
  pushVariants(`${prefix}src/lib/${noBuildPrefix}`);
  if (noBuildPrefix !== relStem) pushVariants(`${prefix}${noBuildPrefix}`);

  for (const c of candidates) {
    const norm = normalizeRelPath(c);
    if (fileSet.has(norm)) return norm;
  }
  return null;
}

function findEnclosingPackage(relPath: string, packages: PackageManifestFact[]): PackageManifestFact | null {
  let best: PackageManifestFact | null = null;
  for (const pkg of packages) {
    if (pkg.dir === '' || relPath.startsWith(`${pkg.dir}/`)) {
      if (!best || pkg.dir.length > best.dir.length) best = pkg;
    }
  }
  return best;
}

const hasModifier = (node: ts.Node, kind: ts.SyntaxKind) =>
  ts.canHaveModifiers(node) && Boolean(ts.getModifiers(node)?.some((m) => m.kind === kind));

export function analyzeRepositorySource(
  reader: RepoReader,
  options: { maxSourceFiles?: number; maxSourceBytes?: number; referencedPackages?: Set<string> } = {},
): DiscoveredSourceFacts {
  const maxSourceFiles = options.maxSourceFiles ?? DEFAULT_MAX_SOURCE_FILES;
  const maxSourceBytes = options.maxSourceBytes ?? DEFAULT_MAX_SOURCE_BYTES;
  const referencedPackages = options.referencedPackages ?? new Set<string>();
  const allFiles = reader.listFiles();
  const allFileSet = new Set(allFiles);

  // 1. Parse package.json manifests
  const manifestPaths = allFiles.filter((rel) => /(?:^|\/)package\.json$/.test(rel) && !isTestOrFixtureFile(rel));
  reader.prefetchFiles?.(manifestPaths, maxSourceBytes);

  const packages: PackageManifestFact[] = [];
  const skippedSourceFiles: SkippedFile[] = [];

  for (const rel of manifestPaths) {
    const read = reader.readFile(rel, maxSourceBytes);
    if ('skippedReason' in read) {
      skippedSourceFiles.push({ path: rel, reason: read.skippedReason });
      continue;
    }
    try {
      const pkg = JSON.parse(read.content) as Record<string, unknown>;
      const name = typeof pkg.name === 'string' ? pkg.name : '';
      if (!name) continue;
      const dir = dirname(rel) === '.' ? '' : dirname(rel);
      const { subpaths, targets } = extractExportsMap(pkg.exports);
      packages.push({
        manifestPath: rel,
        dir,
        name,
        version: typeof pkg.version === 'string' ? pkg.version : null,
        private: pkg.private === true,
        exportSubpaths: subpaths,
        exportTargets: targets,
        mainEntry: typeof pkg.main === 'string' ? pkg.main : null,
        moduleEntry: typeof pkg.module === 'string' ? pkg.module : null,
      });
    } catch {
      skippedSourceFiles.push({ path: rel, reason: 'invalid JSON in package.json' });
    }
  }

  // 2. Prioritize package entry points, MCP directories, and skill-referenced packages
  const priorityEntryFiles = new Set<string>();
  const pkgByName = new Map(packages.map((p) => [p.name, p]));
  for (const pkg of packages) {
    for (const targetList of Object.values(pkg.exportTargets)) {
      for (const t of targetList) {
        const resolved = resolveCandidateFileInRepo(pkg.dir, t, allFileSet);
        if (resolved) priorityEntryFiles.add(resolved);
      }
    }
    for (const entry of [pkg.mainEntry, pkg.moduleEntry]) {
      if (!entry) continue;
      const resolved = resolveCandidateFileInRepo(pkg.dir, entry, allFileSet);
      if (resolved) priorityEntryFiles.add(resolved);
    }
  }

  const scoredPaths = allFiles
    .filter(isSourceCodeFile)
    .map((p) => {
      const enc = findEnclosingPackage(p, packages);
      let tier = 5;
      if (priorityEntryFiles.has(p)) tier = 0;
      else if (/(?:^|\/)(?:mcp|tools)\b/i.test(p) || (enc && /\bmcp\b/i.test(enc.name))) tier = 1;
      else if (enc && referencedPackages.has(enc.name)) tier = 2;
      else if (enc && !enc.private && /(?:^|\/)(?:src|lib|packages|libs)\//.test(p)) tier = 3;
      else if (/(?:^|\/)src\//.test(p)) tier = 4;
      return { p, tier, enc };
    })
    .sort((a, b) => a.tier - b.tier || a.p.localeCompare(b.p));

  const toAnalyze = scoredPaths.slice(0, maxSourceFiles);
  const skippedByLimit = scoredPaths.slice(maxSourceFiles);
  const skippedByLimitSet = new Set(skippedByLimit.map((x) => x.p));
  for (const item of skippedByLimit) {
    skippedSourceFiles.push({ path: item.p, reason: `exceeds maxSourceFiles (${maxSourceFiles})` });
  }
  reader.prefetchFiles?.(toAnalyze.map((x) => x.p), maxSourceBytes);

  const exportsByPackage = new Map<string, Map<string, SourceLocation>>();
  const directExportsByFile = new Map<string, Map<string, SourceLocation>>();
  const directTypeOnlyByFile = new Map<string, Set<string>>();
  const reExportsByFile = new Map<string, FileReExport[]>();
  const analyzedFileSet = new Set<string>();
  const mcpTools: McpToolFact[] = [];
  const mcpToolEnums: McpToolEnumFact[] = [];
  let hasDynamicMcpRegistration = false;
  let sourceFilesAnalyzed = 0;

  for (const item of toAnalyze) {
    const rel = item.p;
    const read = reader.readFile(rel, maxSourceBytes);
    if ('skippedReason' in read) {
      skippedSourceFiles.push({ path: rel, reason: read.skippedReason });
      continue;
    }

    sourceFilesAnalyzed++;
    analyzedFileSet.add(rel);
    const pkgName = item.enc?.name ?? null;
    const scriptKind = rel.endsWith('.tsx')
      ? ts.ScriptKind.TSX
      : rel.endsWith('.jsx')
        ? ts.ScriptKind.JSX
        : rel.endsWith('.js') || rel.endsWith('.mjs') || rel.endsWith('.cjs')
          ? ts.ScriptKind.JS
          : ts.ScriptKind.TS;
    const sf = ts.createSourceFile(rel, read.content, ts.ScriptTarget.Latest, true, scriptKind);

    const fileDirectMap = new Map<string, SourceLocation>();
    const fileTypeOnly = new Set<string>();
    const fileReExports: FileReExport[] = [];
    directExportsByFile.set(rel, fileDirectMap);
    directTypeOnlyByFile.set(rel, fileTypeOnly);
    reExportsByFile.set(rel, fileReExports);

    const recordExport = (symbol: string, line: number, isTypeOnly = false) => {
      const loc: SourceLocation = { path: rel, startLine: line, endLine: line };
      if (!fileDirectMap.has(symbol)) {
        fileDirectMap.set(symbol, loc);
        if (isTypeOnly) fileTypeOnly.add(symbol);
      } else if (!isTypeOnly) {
        fileTypeOnly.delete(symbol);
      }
      if (pkgName) {
        let pkgMap = exportsByPackage.get(pkgName);
        if (!pkgMap) {
          pkgMap = new Map();
          exportsByPackage.set(pkgName, pkgMap);
        }
        if (!pkgMap.has(symbol)) pkgMap.set(symbol, loc);
      }
    };

    const inMcpPackage = /(?:^|\/)mcp(?:\/|$)/i.test(rel) || (pkgName !== null && /\bmcp\b/i.test(pkgName));

    // Per-file MCP server declarations: `const server = new McpServer({ name: '...', ... })`
    const fileMcpServers = new Map<string, { serverId: string; serverName: string; line: number; hasDynamic: boolean }>();
    const scanServers = (n: ts.Node) => {
      if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer) {
        const init = unwrapExpr(n.initializer);
        if (init && ts.isNewExpression(init)) {
          const exprName = ts.isIdentifier(init.expression)
            ? init.expression.text
            : ts.isPropertyAccessExpression(init.expression)
              ? init.expression.name.text
              : '';
          if (exprName === 'McpServer' || exprName === 'Server') {
            const arg0 = unwrapExpr(init.arguments?.[0]);
            const nameVal =
              arg0 && ts.isObjectLiteralExpression(arg0) ? extractStringLiteral(extractObjectProp(arg0, 'name')) : null;
            const sName = nameVal ?? n.name.text;
            fileMcpServers.set(n.name.text, {
              serverId: `${rel}#${sName}`,
              serverName: sName,
              line: lineOf(sf, n.getStart(sf)),
              hasDynamic: false,
            });
          }
        }
      }
      ts.forEachChild(n, scanServers);
    };
    scanServers(sf);
    const defaultFileServer =
      fileMcpServers.size === 1
        ? [...fileMcpServers.values()][0]!
        : { serverId: `${rel}#${pkgName ?? 'default'}`, serverName: pkgName ?? rel, line: 1, hasDynamic: false };

    const constObjectKeys = new Map<string, { keys: string[]; line: number; endLine: number; isDynamic: boolean }>();
    const constStringArrays = new Map<string, { values: string[]; line: number; endLine: number; isDynamic: boolean }>();
    if (inMcpPackage) {
      for (const stmt of sf.statements) {
        if (!ts.isVariableStatement(stmt)) continue;
        for (const decl of stmt.declarationList.declarations) {
          if (!ts.isIdentifier(decl.name) || !decl.initializer) continue;
          const init = unwrapExpr(decl.initializer);
          if (init && ts.isObjectLiteralExpression(init)) {
            const keys: string[] = [];
            let isDynamic = false;
            for (const prop of init.properties) {
              if (!ts.isPropertyAssignment(prop) && !ts.isShorthandPropertyAssignment(prop)) {
                isDynamic = true;
                continue;
              }
              const k = ts.isIdentifier(prop.name)
                ? prop.name.text
                : ts.isStringLiteral(prop.name)
                  ? prop.name.text
                  : null;
              if (k) keys.push(k);
              else isDynamic = true;
            }
            if (keys.length >= 2) {
              constObjectKeys.set(decl.name.text, {
                keys,
                line: lineOf(sf, decl.getStart(sf)),
                endLine: lineOf(sf, decl.getEnd()),
                isDynamic,
              });
            }
          } else if (init && ts.isArrayLiteralExpression(init)) {
            const vals = init.elements.map((e) => extractStringLiteral(e)).filter((v): v is string => v !== null);
            if (vals.length >= 2) {
              constStringArrays.set(decl.name.text, {
                values: vals,
                line: lineOf(sf, decl.getStart(sf)),
                endLine: lineOf(sf, decl.getEnd()),
                isDynamic: vals.length !== init.elements.length,
              });
            }
          }
        }
      }
    }

    const resolveStaticStringEnum = (
      expr: ts.Expression | undefined,
    ): { values: string[]; line?: number; endLine?: number; isDynamic?: boolean } | null => {
      const u = unwrapExpr(expr);
      if (!u) return null;
      if (ts.isArrayLiteralExpression(u)) {
        const vals = u.elements.map((e) => extractStringLiteral(e)).filter((v): v is string => v !== null);
        if (vals.length === u.elements.length && vals.length >= 2) {
          return { values: vals, line: lineOf(sf, u.getStart(sf)), endLine: lineOf(sf, u.getEnd()), isDynamic: false };
        }
      }
      if (ts.isIdentifier(u) && constStringArrays.has(u.text)) {
        const entry = constStringArrays.get(u.text)!;
        return { values: entry.values, line: entry.line, endLine: entry.endLine, isDynamic: entry.isDynamic };
      }
      if (
        ts.isCallExpression(u) &&
        ts.isPropertyAccessExpression(u.expression) &&
        ts.isIdentifier(u.expression.expression) &&
        u.expression.expression.text === 'Object' &&
        u.expression.name.text === 'keys' &&
        u.arguments[0] &&
        ts.isIdentifier(u.arguments[0]) &&
        constObjectKeys.has(u.arguments[0].text)
      ) {
        const entry = constObjectKeys.get(u.arguments[0].text)!;
        return { values: entry.keys, line: entry.line, endLine: entry.endLine, isDynamic: entry.isDynamic };
      }
      return null;
    };

    const visit = (node: ts.Node) => {
      if ((ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) && hasModifier(node, ts.SyntaxKind.ExportKeyword)) {
        recordExport(node.name.text, lineOf(sf, node.getStart(sf)), true);
      } else if (ts.isEnumDeclaration(node) && hasModifier(node, ts.SyntaxKind.ExportKeyword)) {
        recordExport(node.name.text, lineOf(sf, node.getStart(sf)), false);
      } else if ((ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) && hasModifier(node, ts.SyntaxKind.ExportKeyword)) {
        const ln = lineOf(sf, node.getStart(sf));
        if (hasModifier(node, ts.SyntaxKind.DefaultKeyword)) recordExport('default', ln, false);
        if (node.name) recordExport(node.name.text, ln, false);
      } else if (ts.isExportAssignment(node)) {
        recordExport('default', lineOf(sf, node.getStart(sf)), false);
      } else if (ts.isVariableStatement(node) && hasModifier(node, ts.SyntaxKind.ExportKeyword)) {
        for (const decl of node.declarationList.declarations) {
          if (ts.isIdentifier(decl.name)) recordExport(decl.name.text, lineOf(sf, decl.getStart(sf)), false);
          else if (ts.isObjectBindingPattern(decl.name)) {
            for (const el of decl.name.elements) {
              if (ts.isIdentifier(el.name)) recordExport(el.name.text, lineOf(sf, el.getStart(sf)), false);
            }
          }
        }
      } else if (ts.isExportDeclaration(node)) {
        const ln = lineOf(sf, node.getStart(sf));
        const declTypeOnly = Boolean(node.isTypeOnly);
        const modSpec = node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier) ? node.moduleSpecifier.text : null;
        if (node.exportClause && ts.isNamedExports(node.exportClause)) {
          for (const el of node.exportClause.elements) {
            recordExport(el.name.text, lineOf(sf, el.getStart(sf)), declTypeOnly || Boolean(el.isTypeOnly));
          }
          if (modSpec) fileReExports.push({ specifier: modSpec, wildcard: false, isTypeOnly: declTypeOnly, line: ln });
        } else if (node.exportClause && ts.isNamespaceExport(node.exportClause)) {
          recordExport(node.exportClause.name.text, ln, declTypeOnly);
          if (modSpec) fileReExports.push({ specifier: modSpec, wildcard: false, isTypeOnly: declTypeOnly, line: ln });
        } else if (!node.exportClause && modSpec) {
          fileReExports.push({ specifier: modSpec, wildcard: true, isTypeOnly: declTypeOnly, line: ln });
          if (pkgName) recordExport('*', ln, declTypeOnly);
        }
      }

      // MCP Pattern A: `server.tool('tool_name', ...)` or `registerTool('tool_name', ...)`
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
        const meth = node.expression.name.text;
        if (meth === 'tool' || meth === 'registerTool') {
          const recvName = ts.isIdentifier(node.expression.expression) ? node.expression.expression.text : null;
          const srv = (recvName ? fileMcpServers.get(recvName) : undefined) ?? defaultFileServer;
          const arg0 = node.arguments[0];
          const tName = extractStringLiteral(arg0);
          if (tName && /^[a-z][a-z0-9]*_[a-z0-9_]+$/.test(tName)) {
            mcpTools.push({
              name: tName,
              prefix: `${tName.split('_')[0]}_`,
              serverId: srv.serverId,
              serverName: srv.serverName,
              sourcePath: rel,
              line: lineOf(sf, node.getStart(sf)),
            });
          } else if (arg0 && !ts.isObjectLiteralExpression(arg0)) {
            hasDynamicMcpRegistration = true;
            srv.hasDynamic = true;
          }
        }
      }

      // MCP Pattern B: Tool definition objects in MCP packages
      if (ts.isObjectLiteralExpression(node) && inMcpPackage) {
        const nameVal = extractStringLiteral(extractObjectProp(node, 'name'));
        const inputSchemaExpr = unwrapExpr(extractObjectProp(node, 'inputSchema'));
        const hasToolShape =
          Boolean(extractObjectProp(node, 'description')) &&
          (Boolean(inputSchemaExpr) ||
            Boolean(extractObjectProp(node, 'handler')) ||
            Boolean(extractObjectProp(node, 'execute')) ||
            Boolean(extractObjectProp(node, 'parameters')));
        if (nameVal && hasToolShape && /^[a-z][a-z0-9]*_[a-z0-9_]+$/.test(nameVal)) {
          if (inputSchemaExpr && ts.isObjectLiteralExpression(inputSchemaExpr)) {
            const propsExpr = unwrapExpr(extractObjectProp(inputSchemaExpr, 'properties'));
            if (propsExpr && ts.isObjectLiteralExpression(propsExpr)) {
              for (const prop of propsExpr.properties) {
                if (!ts.isPropertyAssignment(prop)) continue;
                const paramName = ts.isIdentifier(prop.name)
                  ? prop.name.text
                  : ts.isStringLiteral(prop.name)
                    ? prop.name.text
                    : null;
                if (!paramName) continue;
                const paramSchema = unwrapExpr(prop.initializer);
                if (!paramSchema || !ts.isObjectLiteralExpression(paramSchema)) continue;
                const enumExpr = extractObjectProp(paramSchema, 'enum');
                const resolvedEnum = resolveStaticStringEnum(enumExpr);
                if (resolvedEnum && resolvedEnum.values.length >= 2) {
                  mcpToolEnums.push({
                    toolName: nameVal,
                    paramName,
                    values: resolvedEnum.values,
                    sourcePath: rel,
                    line: resolvedEnum.line ?? lineOf(sf, enumExpr!.getStart(sf)),
                    endLine: resolvedEnum.endLine ?? lineOf(sf, enumExpr!.getEnd()),
                    isDynamic: resolvedEnum.isDynamic ?? false,
                  });
                }
              }
            }
          }
          mcpTools.push({
            name: nameVal,
            prefix: `${nameVal.split('_')[0]}_`,
            serverId: pkgName ? `pkg:${pkgName}` : defaultFileServer.serverId,
            serverName: pkgName ?? defaultFileServer.serverName,
            sourcePath: rel,
            line: lineOf(sf, node.getStart(sf)),
          });
        }
      }

      ts.forEachChild(node, visit);
    };

    visit(sf);
  }

  // Subpath export resolver over the per-file export + wildcard re-export graph
  const resolveFileModule = (fromFile: string, specifier: string): string | null => {
    if (specifier.startsWith('.')) {
      const fromDir = dirname(fromFile) === '.' ? '' : dirname(fromFile);
      return resolveCandidateFileInRepo(fromDir, specifier, analyzedFileSet);
    }
    const matchedPkg = packages
      .filter((p) => specifier === p.name || specifier.startsWith(`${p.name}/`))
      .sort((a, b) => b.name.length - a.name.length)[0];
    if (!matchedPkg) return null;
    const sub = specifier === matchedPkg.name ? '.' : `./${specifier.slice(matchedPkg.name.length + 1)}`;
    const targets =
      matchedPkg.exportTargets[sub] ??
      (sub === '.' ? [matchedPkg.mainEntry, matchedPkg.moduleEntry].filter((x): x is string => Boolean(x)) : []);
    for (const t of targets) {
      const found = resolveCandidateFileInRepo(matchedPkg.dir, t, analyzedFileSet);
      if (found) return found;
    }
    return null;
  };

  const resolveSubpathExports = (pkgName: string, subpath: string): SubpathExportResolution | null => {
    const pkg = pkgByName.get(pkgName);
    if (!pkg) return null;

    const rawTargets: string[] = [];
    if (pkg.exportTargets[subpath]) {
      rawTargets.push(...pkg.exportTargets[subpath]!);
    } else if (subpath === '.') {
      if (pkg.moduleEntry) rawTargets.push(pkg.moduleEntry);
      if (pkg.mainEntry) rawTargets.push(pkg.mainEntry);
      rawTargets.push('./src/index.ts', './index.ts');
    } else {
      for (const [pattern, tList] of Object.entries(pkg.exportTargets)) {
        if (!pattern.includes('*')) continue;
        const re = new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '([^/]+)')}$`);
        const m = subpath.match(re);
        if (m?.[1]) {
          for (const t of tList) rawTargets.push(t.replace(/\*/g, m[1]));
        }
      }
    }
    if (rawTargets.length > 0 && rawTargets.every((t) => /\.(?:css|scss|less|json|svg|png|wasm)$/i.test(t))) {
      return null;
    }

    let entryFile: string | null = null;
    for (const t of rawTargets) {
      const candidate = resolveCandidateFileInRepo(pkg.dir, t, analyzedFileSet);
      if (candidate) {
        entryFile = candidate;
        break;
      }
    }
    if (!entryFile) {
      for (const t of rawTargets) {
        const existsUnanalyzed = resolveCandidateFileInRepo(pkg.dir, t, allFileSet);
        if (existsUnanalyzed && skippedByLimitSet.has(existsUnanalyzed)) {
          return {
            symbols: new Map(),
            typeOnlySymbols: new Set(),
            complete: false,
            entryPath: existsUnanalyzed,
            unresolvedReason: 'skipped-by-file-cap',
          };
        }
      }
      return { symbols: new Map(), typeOnlySymbols: new Set(), complete: false, entryPath: null };
    }

    const symbols = new Map<string, SourceLocation>();
    const typeOnlySymbols = new Set<string>();
    const visited = new Set<string>();
    let complete = true;
    let unresolvedReason: string | undefined;

    const collectFromFile = (filePath: string, inheritedTypeOnly = false) => {
      if (visited.has(filePath)) return;
      visited.add(filePath);
      const directs = directExportsByFile.get(filePath);
      const fileTO = directTypeOnlyByFile.get(filePath) ?? new Set<string>();
      if (directs) {
        for (const [sym, loc] of directs.entries()) {
          if (sym === '*') continue;
          const isTO = inheritedTypeOnly || fileTO.has(sym);
          if (!symbols.has(sym)) {
            symbols.set(sym, loc);
            if (isTO) typeOnlySymbols.add(sym);
          } else if (!isTO) {
            typeOnlySymbols.delete(sym);
          }
        }
      }
      for (const re of reExportsByFile.get(filePath) ?? []) {
        if (!re.wildcard) continue;
        const target = resolveFileModule(filePath, re.specifier);
        if (target && analyzedFileSet.has(target)) {
          collectFromFile(target, inheritedTypeOnly || re.isTypeOnly);
        } else {
          complete = false;
          unresolvedReason = re.specifier.startsWith('.') ? 'skipped-by-file-cap' : 'external-wildcard-reexport';
        }
      }
    };
    collectFromFile(entryFile, false);
    return { symbols, typeOnlySymbols, complete, entryPath: entryFile, unresolvedReason };
  };

  // Group MCP tools into per-server inventories
  const serverBuckets = new Map<
    string,
    {
      serverId: string;
      serverName: string;
      sourcePath: string;
      line: number;
      toolsByName: Map<string, McpToolFact>;
      duplicateNames: Set<string>;
      hasDynamicRegistration: boolean;
    }
  >();
  for (const t of mcpTools) {
    const sid = t.serverId ?? `${t.sourcePath}#default`;
    const bucket = serverBuckets.get(sid) ?? {
      serverId: sid,
      serverName: t.serverName ?? t.sourcePath,
      sourcePath: t.sourcePath,
      line: t.line,
      toolsByName: new Map<string, McpToolFact>(),
      duplicateNames: new Set<string>(),
      hasDynamicRegistration: false,
    };
    const prev = bucket.toolsByName.get(t.name);
    if (prev && prev.sourcePath === t.sourcePath && prev.line !== t.line) bucket.duplicateNames.add(t.name);
    else if (!prev) bucket.toolsByName.set(t.name, t);
    if (t.line < bucket.line && t.sourcePath === bucket.sourcePath) bucket.line = t.line;
    serverBuckets.set(sid, bucket);
  }
  const mcpServers: McpServerInventory[] = [...serverBuckets.values()]
    .map((b) => ({
      serverId: b.serverId,
      serverName: b.serverName,
      sourcePath: b.sourcePath,
      line: b.line,
      tools: [...b.toolsByName.values()],
      duplicateNames: [...b.duplicateNames],
      hasDynamicRegistration: b.hasDynamicRegistration || hasDynamicMcpRegistration,
    }))
    .sort((a, b) => b.tools.length - a.tools.length || a.serverId.localeCompare(b.serverId));

  const uniqueMcpTools = [...new Map(mcpTools.map((t) => [t.name, t])).values()];

  return {
    packages,
    exportsByPackage,
    resolveSubpathExports,
    mcpTools: uniqueMcpTools,
    mcpServers,
    mcpToolEnums,
    hasDynamicMcpRegistration,
    sourceFilesAnalyzed,
    skippedSourceFiles,
  };
}
