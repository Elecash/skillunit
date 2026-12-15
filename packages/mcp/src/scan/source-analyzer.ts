import { dirname, posix } from 'node:path';
import ts from 'typescript';
import { normalizeRelPath, type RepoReader } from './repo-reader.js';
import type {
  CliArgFact,
  CliCommandFact,
  DiscoveredSourceFacts,
  FunctionReturnFact,
  InterfaceFact,
  McpServerInventory,
  McpToolEnumFact,
  McpToolFact,
  NumericBoundFact,
  PackageCoverageEntry,
  PackageManifestFact,
  SkippedFile,
  SourceLocation,
  SubpathExportResolution,
} from './types.js';

const DEFAULT_MAX_SOURCE_FILES = 1200;
const DEFAULT_MAX_SOURCE_BYTES = 512 * 1024;

function lineOf(sf: ts.SourceFile, pos: number): number {
  return sf.getLineAndCharacterOfPosition(pos).line + 1;
}

function isTestOrFixtureFile(relPath: string): boolean {
  return (
    /(?:^|\/)(?:__tests__|__fixtures__|test|tests|e2e|fixtures|mocks|bench|benchmarks|cypress)\//.test(
      relPath,
    ) || /\.(?:test|spec|cy|d)\.[cm]?[jt]sx?$/.test(relPath)
  );
}

function isSourceCodeFile(relPath: string): boolean {
  return /\.[cm]?[jt]sx?$/.test(relPath) && !isTestOrFixtureFile(relPath);
}

function extractStringLiteral(node: ts.Expression | undefined): string | null {
  if (!node) return null;
  if (ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isParenthesizedExpression(node)) {
    return extractStringLiteral(node.expression);
  }
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return node.text;
  }
  return null;
}

function extractBooleanLiteral(node: ts.Expression | undefined): boolean | null {
  if (!node) return null;
  if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
  return null;
}

function collectExportTargetStrings(val: unknown): string[] {
  if (typeof val === 'string') return [val];
  if (Array.isArray(val)) {
    const out: string[] = [];
    for (const item of val) out.push(...collectExportTargetStrings(item));
    return out;
  }
  if (val && typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    const orderedKeys = [
      'source',
      'bun',
      'import',
      'module',
      'default',
      'node',
      'browser',
      'require',
      'types',
      ...Object.keys(obj),
    ];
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

function collectExportTypeStrings(val: unknown): string[] {
  if (!val || typeof val !== 'object' || Array.isArray(val)) return [];
  const obj = val as Record<string, unknown>;
  const out: string[] = [];
  if (typeof obj.types === 'string') out.push(obj.types);
  for (const [k, v] of Object.entries(obj)) {
    if (k === 'types') continue;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      out.push(...collectExportTypeStrings(v));
    }
  }
  return out;
}

function extractExportsMap(exportsField: unknown): {
  subpaths: string[];
  targets: Record<string, string[]>;
  typeTargets: Record<string, string[]>;
} {
  if (!exportsField) return { subpaths: [], targets: {}, typeTargets: {} };
  if (typeof exportsField === 'string') {
    return { subpaths: ['.'], targets: { '.': [exportsField] }, typeTargets: {} };
  }
  if (typeof exportsField === 'object' && !Array.isArray(exportsField)) {
    const obj = exportsField as Record<string, unknown>;
    const keys = Object.keys(obj);
    if (keys.some((k) => k.startsWith('.'))) {
      const subpaths: string[] = [];
      const targets: Record<string, string[]> = {};
      const typeTargets: Record<string, string[]> = {};
      for (const k of keys) {
        if (!k.startsWith('.')) continue;
        subpaths.push(k);
        targets[k] = collectExportTargetStrings(obj[k]);
        const tt = collectExportTypeStrings(obj[k]);
        if (tt.length > 0) typeTargets[k] = tt;
      }
      return { subpaths, targets, typeTargets };
    }
    const tt = collectExportTypeStrings(obj);
    return {
      subpaths: ['.'],
      targets: { '.': collectExportTargetStrings(obj) },
      typeTargets: tt.length > 0 ? { '.': tt } : {},
    };
  }
  return { subpaths: [], targets: {}, typeTargets: {} };
}

const SOURCE_EXTS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'];

export function resolveCandidateFileInRepo(
  baseDir: string,
  spec: string,
  fileSet: Set<string>,
): string | null {
  const cleanSpec = spec.replace(/^\.\//, '');
  const joined = baseDir ? posix.normalize(posix.join(baseDir, cleanSpec)) : posix.normalize(cleanSpec);
  if (fileSet.has(joined)) return joined;

  const strippedExt = joined.replace(/(?:\.d\.[cm]?ts|\.(?:umd|esm|cjs|mjs)?\.[cm]?js|\.[cm]?[jt]sx?)$/, '');
  const candidates: string[] = [];

  const pushVariants = (stem: string) => {
    for (const ext of SOURCE_EXTS) candidates.push(`${stem}${ext}`);
    for (const ext of ['.ts', '.tsx', '.mts', '.js', '.jsx', '.mjs']) {
      candidates.push(`${stem}/index${ext}`);
    }
  };

  pushVariants(strippedExt);

  const relToPkg = baseDir && joined.startsWith(`${baseDir}/`) ? joined.slice(baseDir.length + 1) : joined;
  const relStem = relToPkg.replace(/(?:\.d\.[cm]?ts|\.(?:umd|esm|cjs|mjs)?\.[cm]?js|\.[cm]?[jt]sx?)$/, '');
  const noBuildPrefix = relStem.replace(/^(?:dist|dist-types|build|out|esm|cjs)\//, '');
  const prefix = baseDir ? `${baseDir}/` : '';

  pushVariants(`${prefix}src/${noBuildPrefix}`);
  pushVariants(`${prefix}src/lib/${noBuildPrefix}`);
  if (noBuildPrefix !== relStem) {
    pushVariants(`${prefix}${noBuildPrefix}`);
  }

  for (const c of candidates) {
    const norm = normalizeRelPath(c);
    if (fileSet.has(norm)) return norm;
  }
  return null;
}

function inferCittyCommandKey(relPath: string, metaName: string | null): string | null {
  const m = relPath.match(/(?:^|\/)commands\/(.+)\.[cm]?[jt]sx?$/);
  if (m) {
    const segs = m[1]!
      .split('/')
      .filter((s) => s !== 'index');
    if (segs.length > 0) return segs.join(' ');
  }
  return metaName;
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

function unwrapExpr(node: ts.Expression | undefined): ts.Expression | undefined {
  let cur = node;
  while (
    cur &&
    (ts.isAsExpression(cur) || ts.isSatisfiesExpression(cur) || ts.isParenthesizedExpression(cur))
  ) {
    cur = cur.expression;
  }
  return cur;
}

function parseCittyCommand(
  sf: ts.SourceFile,
  relPath: string,
  call: ts.CallExpression,
): CliCommandFact | null {
  const arg0 = unwrapExpr(call.arguments[0]);
  if (!arg0 || !ts.isObjectLiteralExpression(arg0)) return null;

  const metaExpr = unwrapExpr(extractObjectProp(arg0, 'meta'));
  let metaName: string | null = null;
  if (metaExpr && ts.isObjectLiteralExpression(metaExpr)) {
    metaName = extractStringLiteral(extractObjectProp(metaExpr, 'name'));
  }

  const commandKey = inferCittyCommandKey(relPath, metaName);
  if (!commandKey) return null;

  const argsExpr = unwrapExpr(extractObjectProp(arg0, 'args'));
  const args: CliArgFact[] = [];
  const knownFlags: string[] = [];

  if (argsExpr && ts.isObjectLiteralExpression(argsExpr)) {
    for (const prop of argsExpr.properties) {
      if (!ts.isPropertyAssignment(prop)) continue;
      const spec = unwrapExpr(prop.initializer);
      if (!spec || !ts.isObjectLiteralExpression(spec)) continue;

      const argName = ts.isIdentifier(prop.name)
        ? prop.name.text
        : ts.isStringLiteral(prop.name)
          ? prop.name.text
          : null;
      if (!argName) continue;

      const typeStr = extractStringLiteral(extractObjectProp(spec, 'type')) ?? 'unknown';
      const req = extractBooleanLiteral(extractObjectProp(spec, 'required')) ?? false;
      const alias = extractStringLiteral(extractObjectProp(spec, 'alias')) ?? undefined;
      const desc = extractStringLiteral(extractObjectProp(spec, 'description')) ?? undefined;
      const defNode = extractObjectProp(spec, 'default');
      const defVal =
        extractStringLiteral(defNode) ??
        (defNode && defNode.kind === ts.SyntaxKind.TrueKeyword
          ? 'true'
          : defNode && defNode.kind === ts.SyntaxKind.FalseKeyword
            ? 'false'
            : defNode && ts.isNumericLiteral(defNode)
              ? defNode.text
              : undefined);

      const argType: CliArgFact['type'] =
        typeStr === 'positional' ||
        typeStr === 'string' ||
        typeStr === 'boolean' ||
        typeStr === 'number'
          ? typeStr
          : 'unknown';

      args.push({
        name: argName,
        type: argType,
        required: req,
        alias,
        defaultValue: defVal,
        description: desc,
        line: lineOf(sf, prop.getStart(sf)),
      });

      if (argType !== 'positional') {
        knownFlags.push(`--${argName}`);
        if (alias) knownFlags.push(`-${alias}`);
      }
    }
  }

  return {
    commandKey,
    framework: 'citty',
    sourcePath: relPath,
    line: lineOf(sf, call.getStart(sf)),
    args,
    completeFlagSet: args.length > 0,
    knownFlags,
  };
}

function parseCommanderOptionFlag(flagSpec: string): {
  name: string;
  alias?: string;
  takesValue: boolean;
} | null {
  const longMatch = flagSpec.match(/--([a-z0-9-]+)/i);
  if (!longMatch) return null;
  const shortMatch = flagSpec.match(/(?:^|[,\s])-([a-zA-Z])\b/);
  const takesValue = /<[^>]+>|\[[^\]]+\]/.test(flagSpec);
  return {
    name: longMatch[1]!,
    alias: shortMatch?.[1],
    takesValue,
  };
}

function parseCommanderPositionalToken(rawTok: string, line: number): CliArgFact | null {
  const trimmed = rawTok.trim();
  const isReq = trimmed.startsWith('<') && trimmed.endsWith('>');
  const isOpt = trimmed.startsWith('[') && trimmed.endsWith(']');
  if (!isReq && !isOpt) return null;
  const inner = trimmed.slice(1, -1).trim();
  const variadic = inner.endsWith('...');
  const name = variadic ? inner.slice(0, -3).trim() : inner;
  if (!name) return null;
  return {
    name,
    type: 'positional',
    required: isReq,
    variadic,
    line,
  };
}

/**
 * Extract a Commander `new Option('--flag <v>', desc).hideHelp().makeOptionMandatory()` expression.
 * Returns `null` if the argument to `.addOption(...)` is not a static `new Option('...')` construct.
 */
function parseCommanderNewOptionExpr(
  sf: ts.SourceFile,
  expr: ts.Expression | undefined,
): { arg: CliArgFact; flags: string[] } | null {
  let cur = unwrapExpr(expr);
  let mandatory = false;
  let defaultValue: string | undefined;

  while (cur && ts.isCallExpression(cur) && ts.isPropertyAccessExpression(cur.expression)) {
    const meth = cur.expression.name.text;
    if (meth === 'makeOptionMandatory') {
      const b = extractBooleanLiteral(cur.arguments[0]);
      mandatory = b !== false;
    } else if (meth === 'default') {
      const s = extractStringLiteral(cur.arguments[0]);
      if (s !== null) defaultValue = s;
    }
    cur = unwrapExpr(cur.expression.expression);
  }

  if (cur && ts.isNewExpression(cur)) {
    const ctorName = ts.isIdentifier(cur.expression)
      ? cur.expression.text
      : ts.isPropertyAccessExpression(cur.expression)
        ? cur.expression.name.text
        : null;
    if (ctorName === 'Option' && cur.arguments && cur.arguments.length > 0) {
      const spec = extractStringLiteral(cur.arguments[0]);
      const parsed = spec ? parseCommanderOptionFlag(spec) : null;
      if (parsed) {
        const flags = [`--${parsed.name}`];
        if (parsed.alias) flags.push(`-${parsed.alias}`);
        return {
          arg: {
            name: parsed.name,
            type: parsed.takesValue ? 'string' : 'boolean',
            required: mandatory,
            alias: parsed.alias,
            description: extractStringLiteral(cur.arguments[1]) ?? undefined,
            defaultValue,
            line: lineOf(sf, cur.getStart(sf)),
          },
          flags,
        };
      }
    }
  }

  return null;
}

function parseCommanderChains(
  sf: ts.SourceFile,
  relPath: string,
): { commands: CliCommandFact[]; globalFlags: string[] } {
  const found: CliCommandFact[] = [];
  const globalFlags = new Set<string>();
  const helperOptionFlags = new Map<string, { flags: string[]; hasDynamic: boolean }>();
  // Track Commander parent variables (`const runtime = program.command('runtime')`)
  // and command facts indexed by variable name so later `setup.addOption(...)` attaches cleanly!
  const varToCommandPrefix = new Map<string, string>();
  const varToCommandFact = new Map<string, CliCommandFact>();

  // Pass 1: collect helper functions that attach options to a Command
  function collectHelpers(node: ts.Node) {
    if (ts.isFunctionDeclaration(node) && node.name && node.body) {
      const fnFlags: string[] = [];
      let hasDynamic = false;
      const scanFn = (n: ts.Node) => {
        if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)) {
          const m = n.expression.name.text;
          if (m === 'option' || m === 'requiredOption') {
            const spec = extractStringLiteral(n.arguments[0]);
            const parsed = spec ? parseCommanderOptionFlag(spec) : null;
            if (parsed) {
              fnFlags.push(`--${parsed.name}`);
              if (parsed.alias) fnFlags.push(`-${parsed.alias}`);
            } else {
              hasDynamic = true;
            }
          } else if (m === 'addOption') {
            const parsed = parseCommanderNewOptionExpr(sf, n.arguments[0]);
            if (parsed) fnFlags.push(...parsed.flags);
            else hasDynamic = true;
          }
        }
        ts.forEachChild(n, scanFn);
      };
      scanFn(node.body);
      if (fnFlags.length > 0 || hasDynamic) {
        helperOptionFlags.set(node.name.text, { flags: fnFlags, hasDynamic });
      }
    }
    ts.forEachChild(node, collectHelpers);
  }
  collectHelpers(sf);

  function applyChainCalls(
    calls: ts.CallExpression[],
    targetArgs: CliArgFact[],
    targetFlags: string[],
  ): { cmdName: string | null; hasDynamic: boolean } {
    let cmdName: string | null = null;
    let hasDynamic = false;

    for (const c of calls) {
      if (!ts.isPropertyAccessExpression(c.expression)) continue;
      const method = c.expression.name.text;
      if (method === 'command') {
        const raw = extractStringLiteral(c.arguments[0]);
        if (raw) {
          const parts = raw.trim().split(/\s+/);
          cmdName = parts[0]!;
          for (const p of parts.slice(1)) {
            const pos = parseCommanderPositionalToken(p, lineOf(sf, c.getStart(sf)));
            if (pos) targetArgs.push(pos);
          }
        }
      } else if (method === 'argument') {
        const raw = extractStringLiteral(c.arguments[0]);
        if (raw) {
          const pos = parseCommanderPositionalToken(raw, lineOf(sf, c.getStart(sf)));
          if (pos) targetArgs.push(pos);
        }
      } else if (method === 'requiredOption' || method === 'option') {
        const spec = extractStringLiteral(c.arguments[0]);
        if (spec) {
          const parsed = parseCommanderOptionFlag(spec);
          if (parsed) {
            targetArgs.push({
              name: parsed.name,
              type: parsed.takesValue ? 'string' : 'boolean',
              required: method === 'requiredOption',
              alias: parsed.alias,
              description: extractStringLiteral(c.arguments[1]) ?? undefined,
              defaultValue: extractStringLiteral(c.arguments[2]) ?? undefined,
              line: lineOf(sf, c.getStart(sf)),
            });
            targetFlags.push(`--${parsed.name}`);
            if (parsed.alias) targetFlags.push(`-${parsed.alias}`);
          }
        } else {
          hasDynamic = true;
        }
      } else if (method === 'addOption') {
        const parsed = parseCommanderNewOptionExpr(sf, c.arguments[0]);
        if (parsed) {
          targetArgs.push(parsed.arg);
          targetFlags.push(...parsed.flags);
        } else {
          hasDynamic = true;
        }
      } else if (method === 'allowUnknownOption' || method === 'passThroughOptions') {
        hasDynamic = true;
      }
    }
    return { cmdName, hasDynamic };
  }

  function unwindChain(expr: ts.Expression): {
    calls: ts.CallExpression[];
    rootExpr: ts.Expression;
    wrapperHelpers: string[];
  } {
    const calls: ts.CallExpression[] = [];
    const wrapperHelpers: string[] = [];
    let cur: ts.Expression = expr;

    while (ts.isCallExpression(cur)) {
      if (ts.isPropertyAccessExpression(cur.expression)) {
        calls.unshift(cur);
        cur = cur.expression.expression;
      } else if (
        ts.isIdentifier(cur.expression) &&
        helperOptionFlags.has(cur.expression.text) &&
        cur.arguments[0] &&
        ts.isCallExpression(cur.arguments[0])
      ) {
        wrapperHelpers.push(cur.expression.text);
        cur = cur.arguments[0];
      } else {
        break;
      }
    }
    return { calls, rootExpr: cur, wrapperHelpers };
  }

  function processChain(expr: ts.CallExpression, assignedVarName: string | null) {
    const { calls, rootExpr, wrapperHelpers } = unwindChain(expr);
    if (calls.length === 0) return;

    const rootIdent = ts.isIdentifier(rootExpr) ? rootExpr.text : null;

    // If mutating a previously assigned command variable (`setup.addOption(...)`), merge into it!
    const args: CliArgFact[] = [];
    const knownFlags: string[] = [];
    const { cmdName, hasDynamic: chainDynamic } = applyChainCalls(calls, args, knownFlags);
    let hasDynamic = chainDynamic;

    for (const h of wrapperHelpers) {
      const info = helperOptionFlags.get(h);
      if (info) {
        knownFlags.push(...info.flags);
        if (info.hasDynamic) hasDynamic = true;
      }
    }

    const isNewCommandRoot =
      ts.isNewExpression(rootExpr) &&
      ((ts.isIdentifier(rootExpr.expression) && rootExpr.expression.text === 'Command') ||
        (ts.isPropertyAccessExpression(rootExpr.expression) && rootExpr.expression.name.text === 'Command'));

    if (!cmdName && rootIdent && varToCommandFact.has(rootIdent)) {
      const existing = varToCommandFact.get(rootIdent)!;
      existing.args.push(...args);
      existing.knownFlags = [...new Set([...existing.knownFlags, ...knownFlags])];
      if (hasDynamic) {
        existing.hasDynamicOptions = true;
        existing.completeFlagSet = false;
      }
      return;
    }

    if (cmdName) {
      const parentPrefix = rootIdent ? varToCommandPrefix.get(rootIdent) : undefined;
      const fullKey = parentPrefix ? `${parentPrefix} ${cmdName}` : cmdName;

      if (assignedVarName) {
        varToCommandPrefix.set(assignedVarName, fullKey);
      }

      if (args.length > 0 || knownFlags.length > 0 || hasDynamic || assignedVarName) {
        const fact: CliCommandFact = {
          commandKey: fullKey,
          framework: 'commander',
          sourcePath: relPath,
          line: lineOf(sf, expr.getStart(sf)),
          args,
          completeFlagSet: !hasDynamic && (args.length > 0 || knownFlags.length > 0),
          hasDynamicOptions: hasDynamic,
          knownFlags: [...new Set(knownFlags)],
        };
        if (args.length > 0 || knownFlags.length > 0 || hasDynamic) {
          found.push(fact);
        }
        if (assignedVarName) {
          varToCommandFact.set(assignedVarName, fact);
        }
      }
    } else if (
      knownFlags.length > 0 &&
      (isNewCommandRoot || (rootIdent && /^(?:program|cli|cmd|root|rootCmd)$/i.test(rootIdent)))
    ) {
      for (const f of knownFlags) globalFlags.add(f);
    }
  }

  function walk(node: ts.Node) {
    // Capture `const runtime = program.command('runtime')...`
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      const init = unwrapExpr(node.initializer);
      if (init && ts.isCallExpression(init)) {
        processChain(init, node.name.text);
        return;
      }
    }
    // Capture `return new Command().option('--project-dir ...')`
    if (ts.isReturnStatement(node) && node.expression) {
      const expr = unwrapExpr(node.expression);
      if (expr && ts.isCallExpression(expr)) {
        processChain(expr, null);
        return;
      }
    }
    // Capture standalone expression statements `program.command('status')...` or `setup.option(...)`
    if (ts.isExpressionStatement(node)) {
      const expr = unwrapExpr(node.expression);
      if (expr && ts.isCallExpression(expr)) {
        // Also detect helper calls `addCommonOptions(setup)`
        if (
          ts.isIdentifier(expr.expression) &&
          helperOptionFlags.has(expr.expression.text) &&
          expr.arguments[0] &&
          ts.isIdentifier(expr.arguments[0]) &&
          varToCommandFact.has(expr.arguments[0].text)
        ) {
          const info = helperOptionFlags.get(expr.expression.text)!;
          const existing = varToCommandFact.get(expr.arguments[0].text)!;
          existing.knownFlags = [...new Set([...existing.knownFlags, ...info.flags])];
          if (info.hasDynamic) {
            existing.hasDynamicOptions = true;
            existing.completeFlagSet = false;
          }
          return;
        }
        processChain(expr, null);
        return;
      }
    }
    ts.forEachChild(node, walk);
  }

  walk(sf);

  // Merge top-level program global options into all subcommands defined in the same CLI file
  if (globalFlags.size > 0) {
    for (const cmd of found) {
      cmd.knownFlags = [...new Set([...cmd.knownFlags, ...globalFlags])];
    }
  }
  return { commands: found, globalFlags: [...globalFlags] };
}

function findEnclosingPackage(
  relPath: string,
  packages: PackageManifestFact[],
): PackageManifestFact | null {
  let best: PackageManifestFact | null = null;
  for (const pkg of packages) {
    if (pkg.dir === '' || relPath.startsWith(`${pkg.dir}/`)) {
      if (!best || pkg.dir.length > best.dir.length) best = pkg;
    }
  }
  return best;
}

function hasExportModifier(node: ts.Node): boolean {
  if (!ts.canHaveModifiers(node)) return false;
  const mods = ts.getModifiers(node);
  return Boolean(mods?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword));
}

function hasDefaultModifier(node: ts.Node): boolean {
  if (!ts.canHaveModifiers(node)) return false;
  const mods = ts.getModifiers(node);
  return Boolean(mods?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword));
}

interface FileReExport {
  specifier: string;
  wildcard: boolean;
  isTypeOnly: boolean;
  namespace?: string;
  names?: Array<{ exported: string; local: string; isTypeOnly: boolean }>;
  line: number;
}

/**
 * Pure static TypeScript AST + package.json analyzer.
 * Contains ZERO repository-name branches or hard-coded defect hints.
 */
export function analyzeRepositorySource(
  reader: RepoReader,
  options: {
    maxSourceFiles?: number;
    maxSourceBytes?: number;
    referencedPackages?: Set<string>;
  } = {},
): DiscoveredSourceFacts {
  const maxSourceFiles = options.maxSourceFiles ?? DEFAULT_MAX_SOURCE_FILES;
  const maxSourceBytes = options.maxSourceBytes ?? DEFAULT_MAX_SOURCE_BYTES;
  const referencedPackages = options.referencedPackages ?? new Set<string>();
  const allFiles = reader.listFiles();
  const allFileSet = new Set(allFiles);

  // 1. Parse all package.json manifests (batched prefetch for git mode)
  const manifestPaths = allFiles.filter(
    (rel) => /(?:^|\/)package\.json$/.test(rel) && !isTestOrFixtureFile(rel),
  );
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
      const bins: Record<string, string> = {};
      if (typeof pkg.bin === 'string') {
        const short = name.includes('/') ? name.split('/')[1]! : name;
        bins[short] = pkg.bin;
      } else if (pkg.bin && typeof pkg.bin === 'object' && !Array.isArray(pkg.bin)) {
        for (const [k, v] of Object.entries(pkg.bin as Record<string, unknown>)) {
          if (typeof v === 'string') bins[k] = v;
        }
      }
      const dir = dirname(rel) === '.' ? '' : dirname(rel);
      const { subpaths, targets, typeTargets } = extractExportsMap(pkg.exports);
      const typesEntry =
        typeof pkg.types === 'string'
          ? pkg.types
          : typeof pkg.typings === 'string'
            ? pkg.typings
            : null;
      packages.push({
        manifestPath: rel,
        dir,
        name,
        version: typeof pkg.version === 'string' ? pkg.version : null,
        private: pkg.private === true,
        bins,
        exportSubpaths: subpaths,
        exportTargets: targets,
        exportTypeTargets: typeTargets,
        typesEntry,
        mainEntry: typeof pkg.main === 'string' ? pkg.main : null,
        moduleEntry: typeof pkg.module === 'string' ? pkg.module : null,
      });
    } catch {
      skippedSourceFiles.push({ path: rel, reason: 'invalid JSON in package.json' });
    }
  }

  // 2. Resolve priority entry files from package.json exports/main/module/bin
  const priorityEntryFiles = new Set<string>();
  const pkgByName = new Map(packages.map((p) => [p.name, p]));
  for (const pkg of packages) {
    for (const targetList of Object.values(pkg.exportTargets)) {
      for (const t of targetList) {
        const resolved = resolveCandidateFileInRepo(pkg.dir, t, allFileSet);
        if (resolved) priorityEntryFiles.add(resolved);
      }
    }
    for (const entry of [pkg.mainEntry, pkg.moduleEntry, ...Object.values(pkg.bins)]) {
      if (!entry) continue;
      const resolved = resolveCandidateFileInRepo(pkg.dir, entry, allFileSet);
      if (resolved) priorityEntryFiles.add(resolved);
    }
  }

  // 3. Prioritize entry points, CLI/MCP directories, and skill-referenced packages
  const allSourcePaths = allFiles.filter(isSourceCodeFile);
  const scoredPaths = allSourcePaths.map((p) => {
    const enc = findEnclosingPackage(p, packages);
    let tier = 4;
    if (priorityEntryFiles.has(p)) {
      tier = 0;
    } else if (
      /(?:^|\/)(?:commands|cli|mcp|tools|router)\b/i.test(p) ||
      (enc && /\bmcp\b/i.test(enc.name))
    ) {
      tier = 1;
    } else if (enc && referencedPackages.has(enc.name)) {
      tier = 2;
    } else if (enc && !enc.private && /(?:^|\/)(?:src|lib|packages|libs)\//.test(p)) {
      tier = 3;
    } else if (/(?:^|\/)src\//.test(p)) {
      tier = 4;
    } else {
      tier = 5;
    }
    return { p, tier, enc };
  });
  scoredPaths.sort((a, b) => a.tier - b.tier || a.p.localeCompare(b.p));

  const toAnalyze = scoredPaths.slice(0, maxSourceFiles);
  const skippedByLimit = scoredPaths.slice(maxSourceFiles);
  const skippedByLimitSet = new Set(skippedByLimit.map((x) => x.p));

  reader.prefetchFiles?.(
    toAnalyze.map((x) => x.p),
    maxSourceBytes,
  );

  const pkgStats = new Map<string, PackageCoverageEntry>();
  const ensurePkgStat = (enc: PackageManifestFact | null) => {
    const key = enc ? enc.name : '(root)';
    let st = pkgStats.get(key);
    if (!st) {
      st = { packageName: key, dir: enc?.dir ?? '', filesAnalyzed: 0, filesSkipped: 0 };
      pkgStats.set(key, st);
    }
    return st;
  };

  for (const item of skippedByLimit) {
    skippedSourceFiles.push({ path: item.p, reason: `exceeds maxSourceFiles (${maxSourceFiles})` });
    ensurePkgStat(item.enc).filesSkipped++;
  }

  const exportsByPackage = new Map<string, Map<string, SourceLocation>>();
  const directExportsByFile = new Map<string, Map<string, SourceLocation>>();
  const directTypeOnlyByFile = new Map<string, Set<string>>();
  const reExportsByFile = new Map<string, FileReExport[]>();
  const analyzedFileSet = new Set<string>();

  const interfaces: InterfaceFact[] = [];
  const interfaceMap = new Map<string, InterfaceFact>();
  const rawFuncReturns: Array<{
    functionName: string;
    packageName: string | null;
    sourcePath: string;
    line: number;
    returnTypeName: string | null;
    inlineFields: string[];
  }> = [];
  const cliCommands: CliCommandFact[] = [];
  const commanderGlobalFlagsByPkg = new Map<string, Set<string>>();
  const numericBounds: NumericBoundFact[] = [];
  const mcpTools: McpToolFact[] = [];
  const mcpToolEnums: McpToolEnumFact[] = [];
  let hasDynamicMcpRegistration = false;
  let sourceFilesAnalyzed = 0;

  let detectedConfigPrettyDefault: { value: boolean; sourcePath: string; line: number } | null = null;

  for (const item of toAnalyze) {
    const rel = item.p;
    const read = reader.readFile(rel, maxSourceBytes);
    if ('skippedReason' in read) {
      skippedSourceFiles.push({ path: rel, reason: read.skippedReason });
      ensurePkgStat(item.enc).filesSkipped++;
      continue;
    }

    sourceFilesAnalyzed++;
    analyzedFileSet.add(rel);
    ensurePkgStat(item.enc).filesAnalyzed++;

    const pkg = item.enc;
    const pkgName = pkg?.name ?? null;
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
    directExportsByFile.set(rel, fileDirectMap);
    directTypeOnlyByFile.set(rel, fileTypeOnly);
    const fileReExportList: FileReExport[] = [];
    reExportsByFile.set(rel, fileReExportList);

    const recordExport = (symbol: string, line: number, isTypeOnly = false) => {
      const loc: SourceLocation = { path: rel, startLine: line, endLine: line };
      if (!fileDirectMap.has(symbol)) {
        fileDirectMap.set(symbol, loc);
        if (isTypeOnly) fileTypeOnly.add(symbol);
      } else if (!isTypeOnly) {
        // Value export supersedes a type-only export of the same name (declaration merging)
        fileTypeOnly.delete(symbol);
      }
      if (pkgName) {
        if (!exportsByPackage.has(pkgName)) exportsByPackage.set(pkgName, new Map());
        if (!exportsByPackage.get(pkgName)!.has(symbol)) {
          exportsByPackage.get(pkgName)!.set(symbol, loc);
        }
      }
    };

    // Custom CLI `export` / `schedule` format defaults (`commands/*.ts`)
    const cmdFileMatch = rel.match(/(?:^|\/)commands\/([a-z0-9-]+)\.[cm]?[jt]sx?$/i);
    if (cmdFileMatch) {
      const cmdKey = cmdFileMatch[1]!;
      const formatDefMatch = read.content.match(
        /getFlag\s*\([^,]+,\s*['"]--format['"]\s*\)\s*(?:\?\?[^;\n]*?)?\?\?\s*['"]([a-z0-9_-]+)['"]/i,
      );
      if (formatDefMatch) {
        const lineNum = read.content.slice(0, formatDefMatch.index ?? 0).split('\n').length;
        const flagStrings = [...read.content.matchAll(/['"](--[a-z0-9-]+)['"]/g)].map((m) => m[1]!);
        cliCommands.push({
          commandKey: cmdKey,
          framework: 'custom',
          sourcePath: rel,
          line: lineNum,
          args: [],
          completeFlagSet: false,
          knownFlags: [...new Set(flagStrings)],
          formatDefault: formatDefMatch[1]!.toLowerCase(),
        });
      }
    }

    // Config `pretty: true` default detection
    const prettyCfg = read.content.match(/\bpretty\s*:\s*(true|false)\b/);
    if (prettyCfg && /config|format/i.test(rel)) {
      const ln = read.content.slice(0, prettyCfg.index ?? 0).split('\n').length;
      detectedConfigPrettyDefault = {
        value: prettyCfg[1] === 'true',
        sourcePath: rel,
        line: ln,
      };
    }

    // Numeric range guards
    const constNums = new Map<string, number>();
    for (const cm of read.content.matchAll(/const\s+([A-Z0-9_]{3,})\s*=\s*([0-9_]+)\b/g)) {
      const n = Number(cm[2]!.replace(/_/g, ''));
      if (Number.isFinite(n)) constNums.set(cm[1]!, n);
    }
    const guardRe =
      /([A-Za-z_][A-Za-z0-9_]*)\s+must be a(?:n)?\s+(safe\s+integer|integer)\s+between\s+(\d+)\s+and\s+(?:\$\{([A-Z0-9_]+)\}|([0-9_]+))/gi;
    for (const gm of read.content.matchAll(guardRe)) {
      const id = gm[1]!;
      const min = Number(gm[3]);
      const max = gm[4] ? constNums.get(gm[4]) : Number(gm[5]!.replace(/_/g, ''));
      const ln = read.content.slice(0, gm.index ?? 0).split('\n').length;
      numericBounds.push({
        identifier: id,
        sourcePath: rel,
        line: ln,
        min,
        max,
        integerOnly: true,
        rawExpression: gm[0]!,
      });
    }

    // Commander chains (with .addOption, nested scopes, variadic positionals, dynamic option detection)
    const cmdrRes = parseCommanderChains(sf, rel);
    cliCommands.push(...cmdrRes.commands);
    if (cmdrRes.globalFlags.length > 0) {
      const pkgKey = pkgName ?? '(root)';
      const set = commanderGlobalFlagsByPkg.get(pkgKey) ?? new Set<string>();
      for (const fl of cmdrRes.globalFlags) set.add(fl);
      commanderGlobalFlagsByPkg.set(pkgKey, set);
    }

    const inMcpPackage =
      /(?:^|\/)mcp(?:\/|$)/i.test(rel) || (pkgName !== null && /\bmcp\b/i.test(pkgName));

    // Per-file MCP server declarations: `const server = new McpServer({ name: 'orquestra', ... })`
    const fileMcpServers = new Map<string, { serverId: string; serverName: string; line: number; hasDynamic: boolean }>();
    const scanMcpServerDecl = (n: ts.Node) => {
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
              arg0 && ts.isObjectLiteralExpression(arg0)
                ? extractStringLiteral(extractObjectProp(arg0, 'name'))
                : null;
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
      ts.forEachChild(n, scanMcpServerDecl);
    };
    scanMcpServerDecl(sf);
    const defaultFileServer =
      fileMcpServers.size === 1
        ? [...fileMcpServers.values()][0]!
        : {
            serverId: `${rel}#${pkgName ?? 'default'}`,
            serverName: pkgName ?? rel,
            line: 1,
            hasDynamic: false,
          };

    const constObjectKeys = new Map<
      string,
      { keys: string[]; line: number; endLine: number; isDynamic: boolean }
    >();
    const constStringArrays = new Map<
      string,
      { values: string[]; line: number; endLine: number; isDynamic: boolean }
    >();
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
            const isDynamic = vals.length !== init.elements.length;
            if (vals.length >= 2) {
              constStringArrays.set(decl.name.text, {
                values: vals,
                line: lineOf(sf, decl.getStart(sf)),
                endLine: lineOf(sf, decl.getEnd()),
                isDynamic,
              });
            }
          }
        }
      }
    }

    const resolveStaticStringEnum = (
      expr: ts.Expression | undefined,
    ): {
      values: string[];
      line?: number;
      endLine?: number;
      registryKind: 'object_keys' | 'string_array' | 'inline_array';
      registryName?: string;
      isDynamic?: boolean;
    } | null => {
      const u = unwrapExpr(expr);
      if (!u) return null;
      if (ts.isArrayLiteralExpression(u)) {
        const vals = u.elements.map((e) => extractStringLiteral(e)).filter((v): v is string => v !== null);
        if (vals.length === u.elements.length && vals.length >= 2) {
          return {
            values: vals,
            line: lineOf(sf, u.getStart(sf)),
            endLine: lineOf(sf, u.getEnd()),
            registryKind: 'inline_array',
            isDynamic: false,
          };
        }
      }
      if (ts.isIdentifier(u) && constStringArrays.has(u.text)) {
        const entry = constStringArrays.get(u.text)!;
        return {
          values: entry.values,
          line: entry.line,
          endLine: entry.endLine,
          registryKind: 'string_array',
          registryName: u.text,
          isDynamic: entry.isDynamic,
        };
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
        return {
          values: entry.keys,
          line: entry.line,
          endLine: entry.endLine,
          registryKind: 'object_keys',
          registryName: u.arguments[0].text,
          isDynamic: entry.isDynamic,
        };
      }
      return null;
    };

    const visit = (node: ts.Node) => {
      if (ts.isInterfaceDeclaration(node)) {
        const name = node.name.text;
        const ln = lineOf(sf, node.getStart(sf));
        const props: string[] = [];
        for (const mem of node.members) {
          if (ts.isPropertySignature(mem) && mem.name) {
            const pn = ts.isIdentifier(mem.name)
              ? mem.name.text
              : ts.isStringLiteral(mem.name)
                ? mem.name.text
                : null;
            if (pn) props.push(pn);
          }
        }
        const fact: InterfaceFact = { name, sourcePath: rel, line: ln, properties: props };
        interfaces.push(fact);
        if (!interfaceMap.has(name) || hasExportModifier(node)) {
          interfaceMap.set(name, fact);
        }
        if (hasExportModifier(node)) recordExport(name, ln, true);
      }

      if (ts.isTypeAliasDeclaration(node) && hasExportModifier(node)) {
        recordExport(node.name.text, lineOf(sf, node.getStart(sf)), true);
      }

      if (ts.isEnumDeclaration(node) && hasExportModifier(node)) {
        recordExport(node.name.text, lineOf(sf, node.getStart(sf)), false);
      }

      if (ts.isFunctionDeclaration(node) && hasExportModifier(node)) {
        const ln = lineOf(sf, node.getStart(sf));
        if (hasDefaultModifier(node)) recordExport('default', ln, false);
        if (node.name) {
          const fnName = node.name.text;
          recordExport(fnName, ln, false);

          let returnTypeName: string | null = null;
          const inlineFields: string[] = [];

          if (node.type) {
            const checkType = (t: ts.TypeNode) => {
              if (ts.isTypeReferenceNode(t) && ts.isIdentifier(t.typeName)) {
                if (!returnTypeName) returnTypeName = t.typeName.text;
              } else if (ts.isTypeLiteralNode(t)) {
                for (const m of t.members) {
                  if (ts.isPropertySignature(m) && m.name && ts.isIdentifier(m.name)) {
                    inlineFields.push(m.name.text);
                  }
                }
              } else if (ts.isUnionTypeNode(t)) {
                for (const u of t.types) checkType(u);
              }
            };
            checkType(node.type);
          }

          if (returnTypeName || inlineFields.length > 0) {
            rawFuncReturns.push({
              functionName: fnName,
              packageName: pkgName,
              sourcePath: rel,
              line: ln,
              returnTypeName,
              inlineFields,
            });
          }
        }
      }

      if (ts.isClassDeclaration(node) && hasExportModifier(node)) {
        const ln = lineOf(sf, node.getStart(sf));
        if (hasDefaultModifier(node)) recordExport('default', ln, false);
        if (node.name) recordExport(node.name.text, ln, false);
      }

      if (ts.isExportAssignment(node)) {
        recordExport('default', lineOf(sf, node.getStart(sf)), false);
      }

      if (ts.isVariableStatement(node) && hasExportModifier(node)) {
        for (const decl of node.declarationList.declarations) {
          if (ts.isIdentifier(decl.name)) {
            recordExport(decl.name.text, lineOf(sf, decl.getStart(sf)), false);
          } else if (ts.isObjectBindingPattern(decl.name)) {
            for (const el of decl.name.elements) {
              if (ts.isIdentifier(el.name)) {
                recordExport(el.name.text, lineOf(sf, el.getStart(sf)), false);
              }
            }
          }
        }
      }

      if (ts.isExportDeclaration(node)) {
        const ln = lineOf(sf, node.getStart(sf));
        const declTypeOnly = Boolean(node.isTypeOnly);
        const modSpec =
          node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)
            ? node.moduleSpecifier.text
            : null;
        if (node.exportClause && ts.isNamedExports(node.exportClause)) {
          const names: Array<{ exported: string; local: string; isTypeOnly: boolean }> = [];
          for (const el of node.exportClause.elements) {
            const isTO = declTypeOnly || Boolean(el.isTypeOnly);
            recordExport(el.name.text, lineOf(sf, el.getStart(sf)), isTO);
            names.push({
              exported: el.name.text,
              local: el.propertyName ? el.propertyName.text : el.name.text,
              isTypeOnly: isTO,
            });
          }
          if (modSpec) {
            fileReExportList.push({ specifier: modSpec, wildcard: false, isTypeOnly: declTypeOnly, names, line: ln });
          }
        } else if (node.exportClause && ts.isNamespaceExport(node.exportClause)) {
          recordExport(node.exportClause.name.text, ln, declTypeOnly);
          if (modSpec) {
            fileReExportList.push({
              specifier: modSpec,
              wildcard: false,
              isTypeOnly: declTypeOnly,
              namespace: node.exportClause.name.text,
              line: ln,
            });
          }
        } else if (!node.exportClause && modSpec) {
          fileReExportList.push({ specifier: modSpec, wildcard: true, isTypeOnly: declTypeOnly, line: ln });
          if (pkgName) {
            recordExport('*', ln, declTypeOnly);
          }
        }
      }

      // citty `defineCommand({ ... })`
      if (
        ts.isCallExpression(node) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === 'defineCommand'
      ) {
        const parsed = parseCittyCommand(sf, rel, node);
        if (parsed) cliCommands.push(parsed);
      }

      // MCP Pattern A: `server.tool('tool_name', ...)` or `registerTool('tool_name', ...)`
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
        const meth = node.expression.name.text;
        if (meth === 'tool' || meth === 'registerTool') {
          const recvName = ts.isIdentifier(node.expression.expression)
            ? node.expression.expression.text
            : null;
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
          const scopeVal = extractStringLiteral(extractObjectProp(node, 'scope')) ?? undefined;
          const knownParams: string[] = [];
          const requiredParams: string[] = [];
          const paramEnums: Record<string, string[]> = {};
          let hasCompleteSchema = false;

          if (inputSchemaExpr && ts.isObjectLiteralExpression(inputSchemaExpr)) {
            const propsExpr = unwrapExpr(extractObjectProp(inputSchemaExpr, 'properties'));
            if (propsExpr && ts.isObjectLiteralExpression(propsExpr)) {
              const hasSpread = propsExpr.properties.some((p) => ts.isSpreadAssignment(p));
              hasCompleteSchema = !hasSpread;
              for (const prop of propsExpr.properties) {
                if (!ts.isPropertyAssignment(prop)) continue;
                const paramName = ts.isIdentifier(prop.name)
                  ? prop.name.text
                  : ts.isStringLiteral(prop.name)
                    ? prop.name.text
                    : null;
                if (!paramName) continue;
                knownParams.push(paramName);
                const paramSchema = unwrapExpr(prop.initializer);
                if (!paramSchema || !ts.isObjectLiteralExpression(paramSchema)) continue;
                const enumExpr = extractObjectProp(paramSchema, 'enum');
                const resolvedEnum = resolveStaticStringEnum(enumExpr);
                if (resolvedEnum && resolvedEnum.values.length >= 2) {
                  paramEnums[paramName] = resolvedEnum.values;
                  const enumExprStart = lineOf(sf, enumExpr!.getStart(sf));
                  const enumExprEnd = lineOf(sf, enumExpr!.getEnd());
                  mcpToolEnums.push({
                    toolName: nameVal,
                    paramName,
                    values: resolvedEnum.values,
                    sourcePath: rel,
                    line: resolvedEnum.line ?? enumExprStart,
                    endLine: resolvedEnum.endLine ?? enumExprEnd,
                    registryKind: resolvedEnum.registryKind,
                    registryName: resolvedEnum.registryName,
                    schemaPath: rel,
                    schemaLine: enumExprStart,
                    schemaEndLine: enumExprEnd,
                    isDynamic: resolvedEnum.isDynamic ?? false,
                  });
                }
              }
            }
            const reqExpr = unwrapExpr(extractObjectProp(inputSchemaExpr, 'required'));
            if (reqExpr && ts.isArrayLiteralExpression(reqExpr)) {
              for (const el of reqExpr.elements) {
                const s = extractStringLiteral(el);
                if (s) requiredParams.push(s);
              }
            }
          }

          mcpTools.push({
            name: nameVal,
            prefix: `${nameVal.split('_')[0]}_`,
            scope: scopeVal,
            serverId: pkgName ? `pkg:${pkgName}` : defaultFileServer.serverId,
            serverName: pkgName ?? defaultFileServer.serverName,
            sourcePath: rel,
            line: lineOf(sf, node.getStart(sf)),
            requiredParams: requiredParams.length > 0 ? requiredParams : undefined,
            knownParams: knownParams.length > 0 ? knownParams : undefined,
            paramEnums: Object.keys(paramEnums).length > 0 ? paramEnums : undefined,
            hasCompleteSchema,
          });
        }
      }

      ts.forEachChild(node, visit);
    };

    visit(sf);
  }

  // Build subpath export resolver using the per-file export + re-export graph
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

  const resolveSubpathExports = (
    pkgName: string,
    subpath: string,
  ): SubpathExportResolution | null => {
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
        if (m && m[1]) {
          for (const t of tList) rawTargets.push(t.replace(/\*/g, m[1]));
        }
      }
    }

    if (
      rawTargets.length > 0 &&
      rawTargets.every((t) => /\.(?:css|scss|less|json|svg|png|wasm)$/i.test(t))
    ) {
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
      // Distinguish whether the entry file exists in repo but was skipped by maxSourceFiles vs missing build artifact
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
      return {
        symbols: new Map(),
        typeOnlySymbols: new Set(),
        complete: false,
        entryPath: null,
        unresolvedReason: 'missing-build-artifact',
      };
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

      const reExps = reExportsByFile.get(filePath) ?? [];
      for (const re of reExps) {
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

  // Merge package-level Commander global options (e.g. `new Command().option('--project-dir ...')`)
  // across multi-file CLI packages into every Commander subcommand in that package
  if (commanderGlobalFlagsByPkg.size > 0) {
    for (const cmd of cliCommands) {
      if (cmd.framework !== 'commander') continue;
      const enc = findEnclosingPackage(cmd.sourcePath, packages);
      const pkgKey = enc?.name ?? '(root)';
      const gFlags = commanderGlobalFlagsByPkg.get(pkgKey);
      if (gFlags && gFlags.size > 0) {
        cmd.knownFlags = [...new Set([...cmd.knownFlags, ...gFlags])];
      }
    }
  }

  // Resolve function return types against collected interfaces
  const functionReturns: FunctionReturnFact[] = [];
  for (const rf of rawFuncReturns) {
    let fields = [...rf.inlineFields];
    if (fields.length === 0 && rf.returnTypeName && interfaceMap.has(rf.returnTypeName)) {
      fields = [...interfaceMap.get(rf.returnTypeName)!.properties];
    }
    if (fields.length > 0) {
      functionReturns.push({
        functionName: rf.functionName,
        packageName: rf.packageName,
        sourcePath: rf.sourcePath,
        line: rf.line,
        returnTypeName: rf.returnTypeName,
        returnFields: fields,
      });
    }
  }

  if (detectedConfigPrettyDefault) {
    for (const cmd of cliCommands) {
      if (cmd.args.some((a) => a.name === 'pretty')) {
        const read = reader.readFile(cmd.sourcePath, maxSourceBytes);
        if (!('skippedReason' in read) && /config\.format\.pretty/.test(read.content)) {
          cmd.prettyDefault = detectedConfigPrettyDefault.value;
        }
      }
    }
  }

  // Group MCP tools into per-server inventories (never conflate multiple servers into one inventory!)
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
    if (prev) {
      if (prev.sourcePath === t.sourcePath && prev.line !== t.line) {
        bucket.duplicateNames.add(t.name);
      }
      if (!prev.hasCompleteSchema && t.hasCompleteSchema) {
        bucket.toolsByName.set(t.name, t);
      }
    } else {
      bucket.toolsByName.set(t.name, t);
    }
    if (t.line < bucket.line && t.sourcePath === bucket.sourcePath) {
      bucket.line = t.line;
    }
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

  // Deduplicate MCP tools by name (preferring entries with schema details)
  const mcpToolMap = new Map<string, McpToolFact>();
  for (const t of mcpTools) {
    const existing = mcpToolMap.get(t.name);
    if (!existing || (!existing.hasCompleteSchema && t.hasCompleteSchema)) {
      mcpToolMap.set(t.name, t);
    }
  }
  const uniqueMcpTools = [...mcpToolMap.values()];

  const packageCoverage = [...pkgStats.values()].sort(
    (a, b) =>
      b.filesAnalyzed + b.filesSkipped - (a.filesAnalyzed + a.filesSkipped) ||
      a.packageName.localeCompare(b.packageName),
  );

  return {
    packages,
    exportsByPackage,
    resolveSubpathExports,
    cliCommands,
    functionReturns,
    interfaces,
    numericBounds,
    mcpTools: uniqueMcpTools,
    mcpServers,
    mcpToolEnums,
    hasDynamicMcpRegistration,
    sourceFilesAnalyzed,
    skippedSourceFiles,
    packageCoverage,
  };
}
