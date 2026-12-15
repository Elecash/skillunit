import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, posix } from 'node:path';
import ts from 'typescript';
import type { ParsedCodeBlock, ParsedMarkdownDocument } from './markdown-parser.js';
import type { RepoReader } from './repo-reader.js';
import { resolveCandidateFileInRepo } from './source-analyzer.js';
import type { AuditFinding, DiscoveredSourceFacts, SourceLocation } from './types.js';

const REPO_VPREFIX = '/__repo__/';
const SNIPPET_VFILE = '/__audit_virtual__/snippet.ts';
const LIB_VFILE = '/__audit_virtual__/lib.d.ts';
const MAX_SNIPPETS_PER_REPO = 25;
const MAX_SNIPPET_LINES = 120;
const MAX_SNIPPET_BYTES = 8 * 1024;
const MAX_SOURCE_READ_BYTES = 512 * 1024;

let cachedStdLibSourceFile: ts.SourceFile | null = null;

function getMinimalEsLibSourceFile(): ts.SourceFile {
  if (cachedStdLibSourceFile) return cachedStdLibSourceFile;
  const require = createRequire(import.meta.url);
  const libFiles = [
    'typescript/lib/lib.es5.d.ts',
    'typescript/lib/lib.es2015.core.d.ts',
    'typescript/lib/lib.es2015.collection.d.ts',
    'typescript/lib/lib.es2015.iterable.d.ts',
    'typescript/lib/lib.es2015.promise.d.ts',
  ];
  const chunks: string[] = [];
  for (const lf of libFiles) {
    try {
      const resolved = require.resolve(lf);
      chunks.push(readFileSync(resolved, 'utf8'));
    } catch {
      // ignore missing optional lib chunk
    }
  }
  chunks.push(
    'declare const console: { log(...a: any[]): void; warn(...a: any[]): void; error(...a: any[]): void; info(...a: any[]): void };',
  );
  cachedStdLibSourceFile = ts.createSourceFile(
    LIB_VFILE,
    chunks.join('\n'),
    ts.ScriptTarget.ES2022,
    true,
  );
  return cachedStdLibSourceFile;
}

function flattenDiagMessage(msg: string | ts.DiagnosticMessageChain): string {
  return ts.flattenDiagnosticMessageText(msg, ' ');
}

function hasPseudocodeEllipsis(code: string): boolean {
  // Strip single-line comments, block comments, and string literals first
  const stripped = code
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/[^\n]*/g, ' ')
    .replace(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`/g, '""');
  // Detect bare `...` not followed by an identifier/bracket/paren (i.e. NOT valid JS spread/rest like `...args` or `...obj`)
  if (/\.\.\.(?!\s*[A-Za-z_$[{\(])/.test(stripped)) return true;
  if (/…/.test(stripped)) return true;
  return false;
}

function hasJsxSyntax(code: string): boolean {
  return /<[A-Z][A-Za-z0-9_]*[\s/>]/.test(code) || /<\/[A-Za-z][A-Za-z0-9_-]*>/.test(code);
}

function extractBlockImportSpecifiers(code: string): string[] {
  const specs: string[] = [];
  for (const m of code.matchAll(/^\s*import\s+(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/gm)) {
    specs.push(m[1]!);
  }
  return specs;
}

function wrapTopLevelAwaitPreservingLines(code: string): { text: string; wrapped: boolean } {
  if (!/\bawait\b/.test(code)) return { text: code, wrapped: false };
  // Keep import statements at top level, wrap remaining statements on the same lines using an async IIFE
  const lines = code.split('\n');
  let lastImportEnd = -1;
  let inMultiImport = false;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!;
    if (inMultiImport) {
      if (/\bfrom\s+['"][^'"]+['"]/.test(l)) {
        lastImportEnd = i;
        inMultiImport = false;
      }
      continue;
    }
    if (/^\s*import\s+/.test(l)) {
      if (/\bfrom\s+['"][^'"]+['"]/.test(l) || /^\s*import\s+['"][^'"]+['"]/.test(l)) {
        lastImportEnd = i;
      } else {
        inMultiImport = true;
      }
    }
  }
  if (lastImportEnd < 0 || lastImportEnd >= lines.length - 1) return { text: code, wrapped: false };
  const head = lines.slice(0, lastImportEnd + 1);
  const tail = lines.slice(lastImportEnd + 1);
  // Put `async function __audit_snippet__() {` on the same line as the first tail line so line numbers stay 1:1!
  tail[0] = `async function __audit_snippet__() { ${tail[0]!}`;
  tail[tail.length - 1] = `${tail[tail.length - 1]!} }`;
  return { text: [...head, ...tail].join('\n'), wrapped: true };
}

function findNodeAtPosition(sf: ts.SourceFile, pos: number): ts.Node | null {
  let best: ts.Node | null = null;
  function visit(n: ts.Node) {
    if (pos >= n.getStart(sf) && pos <= n.getEnd()) {
      best = n;
      ts.forEachChild(n, visit);
    }
  }
  visit(sf);
  return best;
}

function getRepoDeclarationLocation(symbol: ts.Symbol | undefined): SourceLocation | null {
  if (!symbol) return null;
  const decls = symbol.getDeclarations() ?? [];
  for (const d of decls) {
    const sf = d.getSourceFile();
    if (sf.fileName.startsWith(REPO_VPREFIX)) {
      const rel = sf.fileName.slice(REPO_VPREFIX.length);
      const ln = sf.getLineAndCharacterOfPosition(d.getStart(sf)).line + 1;
      return { path: rel, startLine: ln, endLine: ln };
    }
  }
  return null;
}

function findEnclosingCallExpression(node: ts.Node | null): ts.CallExpression | null {
  let cur = node;
  while (cur) {
    if (ts.isCallExpression(cur)) return cur;
    cur = cur.parent;
  }
  return null;
}

export interface TsSnippetCheckResult {
  findings: AuditFinding[];
  verifiedChecks: AuditFinding[];
  skippedSnippets: Array<{ path: string; startLine: number; reason: string }>;
}

/**
 * Checks self-contained TypeScript snippets from Markdown against tracked local repository
 * source/declarations using the TypeScript Compiler API purely in memory (`noEmit: true`).
 * Abstains cleanly on missing third-party dependencies, JSX, pseudocode, truncated snippets,
 * undeclared prose variables, and ambiguous multi-overload calls.
 */
export function checkTypeScriptSnippets(
  reader: RepoReader,
  docs: ParsedMarkdownDocument[],
  facts: DiscoveredSourceFacts,
): TsSnippetCheckResult {
  const findings: AuditFinding[] = [];
  const verifiedChecks: AuditFinding[] = [];
  const skippedSnippets: Array<{ path: string; startLine: number; reason: string }> = [];

  if (facts.packages.length === 0) return { findings, verifiedChecks, skippedSnippets };

  const allFileSet = new Set(reader.listFiles());
  const repoSourceFileCache = new Map<string, ts.SourceFile | null>();
  const stdLibSf = getMinimalEsLibSourceFile();

  // Map local package specifiers (`pkg` and `pkg/subpath`) -> tracked repo entry path.
  // Prefer authoritative TypeScript declaration files (`exports[sub].types` or `package.json#types`)
  // over plain `.js` source files whose JSDoc annotations may be partial!
  const resolveLocalPackageSpec = (spec: string): string | null => {
    if (spec.startsWith('.') || spec.startsWith('/')) return null;
    const matchedPkg = facts.packages
      .filter((p) => spec === p.name || spec.startsWith(`${p.name}/`))
      .sort((a, b) => b.name.length - a.name.length)[0];
    if (!matchedPkg) return null;
    const subpath = spec === matchedPkg.name ? '.' : `./${spec.slice(matchedPkg.name.length + 1)}`;

    // 1. Prefer explicit `.d.ts` declaration targets from package.json `exports[sub].types` or `types`
    const typeCandidates: string[] = [];
    if (matchedPkg.exportTypeTargets?.[subpath]) {
      typeCandidates.push(...matchedPkg.exportTypeTargets[subpath]!);
    }
    if (subpath === '.' && matchedPkg.typesEntry) {
      typeCandidates.push(matchedPkg.typesEntry);
    }
    for (const tc of typeCandidates) {
      const foundDts = resolveCandidateFileInRepo(matchedPkg.dir, tc, allFileSet);
      if (foundDts && /\.d\.[cm]?ts$/i.test(foundDts)) {
        return foundDts;
      }
    }

    // 2. Fallback to resolved source entry point
    const res = facts.resolveSubpathExports(matchedPkg.name, subpath);
    if (res?.entryPath && /\.[cm]?[jt]sx?$/.test(res.entryPath)) {
      return res.entryPath;
    }
    return null;
  };

  const getRepoSourceFile = (vFileName: string): ts.SourceFile | undefined => {
    if (vFileName === LIB_VFILE) return stdLibSf;
    if (!vFileName.startsWith(REPO_VPREFIX)) return undefined;
    const rel = vFileName.slice(REPO_VPREFIX.length);
    if (repoSourceFileCache.has(rel)) return repoSourceFileCache.get(rel) ?? undefined;
    const read = reader.readFile(rel, MAX_SOURCE_READ_BYTES);
    if ('skippedReason' in read) {
      repoSourceFileCache.set(rel, null);
      return undefined;
    }
    const scriptKind = rel.endsWith('.tsx')
      ? ts.ScriptKind.TSX
      : rel.endsWith('.jsx')
        ? ts.ScriptKind.JSX
        : rel.endsWith('.js') || rel.endsWith('.mjs') || rel.endsWith('.cjs')
          ? ts.ScriptKind.JS
          : ts.ScriptKind.TS;
    const sf = ts.createSourceFile(vFileName, read.content, ts.ScriptTarget.ES2022, true, scriptKind);
    repoSourceFileCache.set(rel, sf);
    return sf;
  };

  let snippetCount = 0;
  let seq = 0;
  let verSeq = 0;

  for (const doc of docs) {
    for (const block of doc.codeBlocks) {
      if (!['ts', 'tsx', 'js', 'jsx', 'mjs'].includes(block.lang)) continue;
      if (snippetCount >= MAX_SNIPPETS_PER_REPO) {
        skippedSnippets.push({ path: doc.path, startLine: block.startLine, reason: 'skipped-snippet-cap' });
        continue;
      }
      if (block.content.length > MAX_SNIPPET_BYTES) {
        skippedSnippets.push({ path: doc.path, startLine: block.startLine, reason: 'skipped-snippet-too-large' });
        continue;
      }
      const blockLines = block.content.split('\n');
      if (blockLines.length > MAX_SNIPPET_LINES) {
        skippedSnippets.push({ path: doc.path, startLine: block.startLine, reason: 'skipped-snippet-too-large' });
        continue;
      }
      if (hasJsxSyntax(block.content)) {
        skippedSnippets.push({ path: doc.path, startLine: block.startLine, reason: 'skipped-snippet-jsx' });
        continue;
      }
      if (hasPseudocodeEllipsis(block.content)) {
        skippedSnippets.push({ path: doc.path, startLine: block.startLine, reason: 'skipped-snippet-pseudocode' });
        continue;
      }

      const specs = extractBlockImportSpecifiers(block.content);
      if (specs.length === 0) {
        skippedSnippets.push({ path: doc.path, startLine: block.startLine, reason: 'skipped-snippet-no-local-import' });
        continue;
      }

      // Require >= 1 local workspace package import AND 0 unresolved external/relative imports
      let hasLocalPkg = false;
      let hasUnresolvedImport = false;
      for (const spec of specs) {
        if (spec.startsWith('.') || spec.startsWith('/')) {
          hasUnresolvedImport = true;
          break;
        }
        const resolved = resolveLocalPackageSpec(spec);
        if (resolved) {
          hasLocalPkg = true;
        } else {
          hasUnresolvedImport = true;
          break;
        }
      }
      if (!hasLocalPkg || hasUnresolvedImport) {
        skippedSnippets.push({ path: doc.path, startLine: block.startLine, reason: 'skipped-snippet-external-dep' });
        continue;
      }

      snippetCount++;
      const prepared = wrapTopLevelAwaitPreservingLines(block.content);
      const snippetSf = ts.createSourceFile(
        SNIPPET_VFILE,
        prepared.text,
        ts.ScriptTarget.ES2022,
        true,
        ts.ScriptKind.TS,
      );

      const compilerOptions: ts.CompilerOptions = {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext,
        moduleResolution: ts.ModuleResolutionKind.Bundler,
        noEmit: true,
        strict: false,
        strictNullChecks: false,
        noImplicitAny: false,
        skipLibCheck: true,
        allowJs: true,
        isolatedModules: false,
      };

      const host: ts.CompilerHost = {
        getSourceFile: (fileName) => {
          if (fileName === SNIPPET_VFILE) return snippetSf;
          return getRepoSourceFile(fileName);
        },
        getDefaultLibFileName: () => LIB_VFILE,
        writeFile: () => {},
        getCurrentDirectory: () => '/',
        getCanonicalFileName: (f) => f,
        useCaseSensitiveFileNames: () => true,
        getNewLine: () => '\n',
        fileExists: (fileName) => {
          if (fileName === SNIPPET_VFILE || fileName === LIB_VFILE) return true;
          if (fileName.startsWith(REPO_VPREFIX)) {
            return allFileSet.has(fileName.slice(REPO_VPREFIX.length));
          }
          return false;
        },
        readFile: (fileName) => {
          if (fileName === SNIPPET_VFILE) return prepared.text;
          if (fileName.startsWith(REPO_VPREFIX)) {
            const r = reader.readFile(fileName.slice(REPO_VPREFIX.length), MAX_SOURCE_READ_BYTES);
            return 'content' in r ? r.content : undefined;
          }
          return undefined;
        },
        resolveModuleNames: (moduleNames, containingFile) => {
          return moduleNames.map((modName) => {
            const localEntry = resolveLocalPackageSpec(modName);
            if (localEntry) {
              return {
                resolvedFileName: `${REPO_VPREFIX}${localEntry}`,
                extension: localEntry.endsWith('.tsx')
                  ? ts.Extension.Tsx
                  : localEntry.endsWith('.js') || localEntry.endsWith('.mjs')
                    ? ts.Extension.Js
                    : ts.Extension.Ts,
                isExternalLibraryImport: false,
              };
            }
            if (modName.startsWith('.') && containingFile.startsWith(REPO_VPREFIX)) {
              const fromRel = containingFile.slice(REPO_VPREFIX.length);
              const fromDir = dirname(fromRel) === '.' ? '' : dirname(fromRel);
              const target = resolveCandidateFileInRepo(fromDir, modName, allFileSet);
              if (target) {
                const ext = target.endsWith('.tsx')
                  ? ts.Extension.Tsx
                  : target.endsWith('.d.ts')
                    ? ts.Extension.Dts
                    : target.endsWith('.js') || target.endsWith('.mjs')
                      ? ts.Extension.Js
                      : ts.Extension.Ts;
                return {
                  resolvedFileName: `${REPO_VPREFIX}${target}`,
                  extension: ext,
                  isExternalLibraryImport: false,
                };
              }
            }
            return undefined;
          });
        },
      };

      const program = ts.createProgram([SNIPPET_VFILE], compilerOptions, host);
      if (program.getSyntacticDiagnostics(snippetSf).length > 0) {
        // Abstain on truncated / syntactically invalid pseudocode snippets
        continue;
      }

      const checker = program.getTypeChecker();
      const semanticDiags = program.getSemanticDiagnostics(snippetSf);

      // If any module failed to resolve, abstain on the whole snippet
      if (semanticDiags.some((d) => d.code === 2307)) continue;

      // Track lines with undeclared identifiers (`TS2304`, e.g. variables from surrounding prose)
      const undeclaredNameLines = new Set<number>();
      for (const d of semanticDiags) {
        if (d.code === 2304 && d.start !== undefined) {
          undeclaredNameLines.add(snippetSf.getLineAndCharacterOfPosition(d.start).line);
        }
      }

      let emittedForBlock = 0;

      for (const d of semanticDiags) {
        if (d.start === undefined) continue;
        const localLineIdx = snippetSf.getLineAndCharacterOfPosition(d.start).line;
        if (undeclaredNameLines.has(localLineIdx)) continue;
        const docLine = block.startLine + localLineIdx;
        const statementText = (blockLines[localLineIdx] ?? '').trim();
        const msg = flattenDiagMessage(d.messageText);
        const nodeAtPos = findNodeAtPosition(snippetSf, d.start);

        // 1. Missing or excess required arguments on a locally-declared function (`TS2554` / `TS2555`)
        if (d.code === 2554 || d.code === 2555) {
          const call = findEnclosingCallExpression(nodeAtPos);
          if (!call) continue;
          const calleeType = checker.getTypeAtLocation(call.expression);
          const sigs = calleeType.getCallSignatures();
          // Abstain on ambiguous multi-overload functions
          if (sigs.length !== 1) continue;
          const sig = sigs[0]!;
          const decl = sig.getDeclaration();
          if (!decl || !decl.getSourceFile().fileName.startsWith(REPO_VPREFIX)) continue;
          const declSf = decl.getSourceFile();
          const srcLoc: SourceLocation = {
            path: declSf.fileName.slice(REPO_VPREFIX.length),
            startLine: declSf.getLineAndCharacterOfPosition(decl.getStart(declSf)).line + 1,
            endLine: declSf.getLineAndCharacterOfPosition(decl.getStart(declSf)).line + 1,
          };
          const sigStr = checker.signatureToString(sig);
          const calleeName = call.expression.getText(snippetSf);
          emittedForBlock++;
          findings.push({
            id: `ts-${String(++seq).padStart(4, '0')}`,
            ruleId: 'ts/invalid-argument-count',
            status: 'confirmed',
            causeKey: `ts/invalid-argument-count|${calleeName}|${srcLoc.path}:${srcLoc.startLine}`,
            docLocation: { path: doc.path, startLine: docLine, endLine: docLine },
            sourceLocation: srcLoc,
            evidence: statementText,
            explanation: `${msg} Calling \`${calleeName}\` against signature \`${sigStr}\` at ${srcLoc.path}:L${srcLoc.startLine}.`,
            correction: `Update the \`${calleeName}(...)\` call to match signature \`${sigStr}\`.`,
          });
          continue;
        }

        // 2. Unknown object literal property passed to a local options/config type (`TS2353` / `TS2561`)
        if (d.code === 2353 || d.code === 2561) {
          const call = findEnclosingCallExpression(nodeAtPos);
          let srcLoc: SourceLocation | null = null;
          let sigHint = '';
          if (call) {
            const calleeType = checker.getTypeAtLocation(call.expression);
            const sigs = calleeType.getCallSignatures();
            if (sigs.length === 1 && sigs[0]!.getDeclaration()) {
              const decl = sigs[0]!.getDeclaration()!;
              if (decl.getSourceFile().fileName.startsWith(REPO_VPREFIX)) {
                const declSf = decl.getSourceFile();
                srcLoc = {
                  path: declSf.fileName.slice(REPO_VPREFIX.length),
                  startLine: declSf.getLineAndCharacterOfPosition(decl.getStart(declSf)).line + 1,
                  endLine: declSf.getLineAndCharacterOfPosition(decl.getStart(declSf)).line + 1,
                };
                sigHint = ` (signature \`${checker.signatureToString(sigs[0]!)}\`)`;
              }
            }
          }
          if (!srcLoc) continue;
          const propMatch = msg.match(/'([^']+)' does not exist in type '([^']+)'/);
          const didYouMean = msg.match(/Did you mean to write '([^']+)'/);
          const badProp = propMatch?.[1] ?? 'property';
          emittedForBlock++;
          findings.push({
            id: `ts-${String(++seq).padStart(4, '0')}`,
            ruleId: 'ts/unknown-option-property',
            status: 'confirmed',
            causeKey: `ts/unknown-option-property|${badProp}|${srcLoc.path}:${srcLoc.startLine}`,
            docLocation: { path: doc.path, startLine: docLine, endLine: docLine },
            sourceLocation: srcLoc,
            evidence: statementText,
            explanation: `${msg}${sigHint} at ${srcLoc.path}:L${srcLoc.startLine}.`,
            correction: didYouMean
              ? `Replace property \`${badProp}\` with \`${didYouMean[1]}\`.`
              : `Remove or rename unknown property \`${badProp}\` to match ${srcLoc.path}:L${srcLoc.startLine}.`,
          });
          continue;
        }

        // 3. Invalid string/number literal assigned to a finite literal union (`TS2322` / `TS2345`)
        if (d.code === 2322 || d.code === 2345) {
          let badLit: string | null = null;
          let allowedUnion: string | null = null;

          const directMatch = msg.match(
            /Type '(["'][^"']+["']|\d+)' is not assignable to type '((?:["'][^"']+["']|\d+)(?:\s*\|\s*(?:["'][^"']+["']|\d+))+)'/,
          );
          if (directMatch) {
            badLit = directMatch[1]!;
            allowedUnion = directMatch[2]!;
          } else {
            // Handle named literal union type aliases (e.g. `type FormatMode = 'compact' | 'pretty'`)
            const aliasMatch = msg.match(/Type '(["'][^"']+["']|\d+)' is not assignable to type '([A-Za-z_$][A-Za-z0-9_$]*)'/);
            if (aliasMatch && nodeAtPos) {
              badLit = aliasMatch[1]!;
              // Resolve the contextual / property type from TypeScript's TypeChecker
              let targetType: ts.Type | undefined;
              const parent = nodeAtPos.parent;
              if (parent && ts.isPropertyAssignment(parent)) {
                targetType = checker.getContextualType(parent.initializer);
              } else if (ts.isExpression(nodeAtPos)) {
                targetType = checker.getContextualType(nodeAtPos);
              }
              if (targetType && targetType.isUnion()) {
                const members = targetType.types.filter(
                  (t) => !(t.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null)),
                );
                if (
                  members.length >= 2 &&
                  members.every((t) => t.isStringLiteral() || t.isNumberLiteral())
                ) {
                  allowedUnion = members.map((t) => checker.typeToString(t)).join(' | ');
                }
              }
            }
          }
          if (!badLit || !allowedUnion) continue;
          const call = findEnclosingCallExpression(nodeAtPos);
          let srcLoc: SourceLocation | null = null;
          let sigHint = '';
          if (call) {
            const calleeType = checker.getTypeAtLocation(call.expression);
            const sigs = calleeType.getCallSignatures();
            if (sigs.length === 1 && sigs[0]!.getDeclaration()) {
              const decl = sigs[0]!.getDeclaration()!;
              if (decl.getSourceFile().fileName.startsWith(REPO_VPREFIX)) {
                const declSf = decl.getSourceFile();
                srcLoc = {
                  path: declSf.fileName.slice(REPO_VPREFIX.length),
                  startLine: declSf.getLineAndCharacterOfPosition(decl.getStart(declSf)).line + 1,
                  endLine: declSf.getLineAndCharacterOfPosition(decl.getStart(declSf)).line + 1,
                };
                sigHint = ` against \`${checker.signatureToString(sigs[0]!)}\``;
              }
            }
          }
          if (!srcLoc) continue;
          emittedForBlock++;
          findings.push({
            id: `ts-${String(++seq).padStart(4, '0')}`,
            ruleId: 'ts/invalid-literal-union',
            status: 'confirmed',
            causeKey: `ts/invalid-literal-union|${badLit}|${allowedUnion}`,
            docLocation: { path: doc.path, startLine: docLine, endLine: docLine },
            sourceLocation: srcLoc,
            evidence: statementText,
            explanation: `Literal ${badLit} is not in allowed union \`${allowedUnion}\`${sigHint} at ${srcLoc.path}:L${srcLoc.startLine}.`,
            correction: `Replace ${badLit} with one of: ${allowedUnion}.`,
          });
          continue;
        }

        // 4. Non-existent property accessed on a locally-typed return value/interface (`TS2339`)
        if (d.code === 2339 && nodeAtPos && nodeAtPos.parent && ts.isPropertyAccessExpression(nodeAtPos.parent)) {
          const objType = checker.getTypeAtLocation(nodeAtPos.parent.expression);
          const sym = objType.getSymbol() ?? objType.aliasSymbol;
          const srcLoc = getRepoDeclarationLocation(sym);
          if (!srcLoc) continue;
          const propName = nodeAtPos.parent.name.text;
          const typeStr = checker.typeToString(objType);
          emittedForBlock++;
          findings.push({
            id: `ts-${String(++seq).padStart(4, '0')}`,
            ruleId: 'ts/missing-return-property',
            status: 'confirmed',
            causeKey: `ts/missing-return-property|${typeStr}|${propName}`,
            docLocation: { path: doc.path, startLine: docLine, endLine: docLine },
            sourceLocation: srcLoc,
            evidence: statementText,
            explanation: `Property \`${propName}\` does not exist on local type \`${typeStr}\` declared at ${srcLoc.path}:L${srcLoc.startLine}.`,
            correction: `Remove or replace \`${propName}\` with a property defined on \`${typeStr}\`.`,
          });
        }
      }

      // If self-contained snippet type-checked cleanly with zero semantic diagnostics, record verified check!
      if (emittedForBlock === 0 && undeclaredNameLines.size === 0 && semanticDiags.length === 0) {
        const firstSpec = specs[0]!;
        const entryRel = resolveLocalPackageSpec(firstSpec);
        verifiedChecks.push({
          id: `ver-ts-${String(++verSeq).padStart(4, '0')}`,
          ruleId: 'ts/snippet-verified',
          status: 'verified',
          docLocation: { path: doc.path, startLine: block.startLine, endLine: block.endLine },
          sourceLocation: entryRel ? { path: entryRel, startLine: 1, endLine: 1 } : null,
          evidence: blockLines[0]?.trim() ?? firstSpec,
          explanation: `Self-contained TypeScript snippet (${blockLines.length} lines) type-checked cleanly against local package \`${firstSpec}\`.`,
        });
      }
    }
  }

  return { findings, verifiedChecks, skippedSnippets };
}
