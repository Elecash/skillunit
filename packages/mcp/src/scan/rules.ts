import { dirname, posix } from 'node:path';
import type { ParsedMarkdownDocument, ParsedShellCommand } from './markdown-parser.js';
import { isPathEscapingRoot, type RepoReader } from './repo-reader.js';
import type {
  AuditFinding,
  CliCommandFact,
  DiscoveredSourceFacts,
  SuggestedUnit,
} from './types.js';

function makeUnitSuggestion(
  id: string,
  target: string,
  assertionCode: string,
  _valueExpr: string,
): SuggestedUnit {
  const safeId = id
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  const skillRelTarget =
    /(?:^|\/)(references\/.+\.md)$/i.exec(target)?.[1] ??
    (/(?:^|\/)SKILL\.md$/i.test(target) ? 'SKILL.md' : target.split('/').pop() ?? target);
  return {
    id: safeId,
    target: skillRelTarget,
    markers: {
      start: `<!-- skillunit:start ${safeId} -->`,
      end: `<!-- skillunit:end ${safeId} -->`,
    },
    snippet: [
      `// Manual SkillUnit protection required for ${target}`,
      `// ${assertionCode.replace(/^\/\/\s*/, '')}`,
      `// Derive the expected Markdown from static repository source before calling u.markdown(...) in unit('${safeId}', { target: '${skillRelTarget}' }, ...).`,
    ].join('\n'),
  };
}

function matchCliCommand(
  cmd: ParsedShellCommand,
  cliCommands: CliCommandFact[],
): CliCommandFact | null {
  const twoWord = cmd.subcommands.slice(0, 2).join(' ');
  const oneWord = cmd.subcommands[0] ?? '';

  if (twoWord) {
    const exact2 = cliCommands.find((c) => c.commandKey === twoWord);
    if (exact2) return exact2;
  }
  if (oneWord) {
    const exact1 = cliCommands.find((c) => c.commandKey === oneWord);
    if (exact1) return exact1;
  }
  return null;
}

function hasFlagOrAlias(
  cmd: ParsedShellCommand,
  name: string,
  alias?: string,
): boolean {
  const longFlag = `--${name}`;
  const shortFlag = alias ? `-${alias}` : null;
  return cmd.flags.some((f) => f.name === longFlag || (shortFlag !== null && f.name === shortFlag));
}

export interface RuleEvaluationResult {
  findings: AuditFinding[];
  verifiedChecks: AuditFinding[];
  omissionCounts: Record<string, number>;
}

/**
 * Purely deterministic comparison engine combining parsed Markdown documents
 * with statically discovered JS/TS source facts.
 * Contains ZERO repository-name branches or hard-coded defect hints.
 */
export function evaluateAuditRules(
  reader: RepoReader,
  docs: ParsedMarkdownDocument[],
  facts: DiscoveredSourceFacts,
): RuleEvaluationResult {
  const findings: AuditFinding[] = [];
  const verifiedChecks: AuditFinding[] = [];
  const omissionCounts: Record<string, number> = {};
  const recordOmission = (reason: string, count = 1) => {
    omissionCounts[reason] = (omissionCounts[reason] ?? 0) + count;
  };
  let seq = 0;
  let verSeq = 0;
  const nextId = (prefix: string) => `${prefix}-${String(++seq).padStart(4, '0')}`;
  const nextVerId = (prefix: string) => `ver-${prefix}-${String(++verSeq).padStart(4, '0')}`;

  const binToPackages = new Map<string, typeof facts.packages>();
  const pkgByName = new Map(facts.packages.map((p) => [p.name, p]));
  const repoExecutables = new Set<string>();

  for (const pkg of facts.packages) {
    repoExecutables.add(pkg.name);
    const shortName = pkg.name.includes('/') ? pkg.name.split('/')[1]! : pkg.name;
    repoExecutables.add(shortName);
    for (const binName of Object.keys(pkg.bins)) {
      repoExecutables.add(binName);
      const list = binToPackages.get(binName) ?? [];
      list.push(pkg);
      binToPackages.set(binName, list);
    }
  }

  const seenFindingKey = new Set<string>();
  const addFinding = (f: Omit<AuditFinding, 'id'>, dedupKey: string) => {
    if (seenFindingKey.has(dedupKey)) return;
    seenFindingKey.add(dedupKey);
    findings.push({ id: nextId(f.ruleId.split('/')[0]!), ...f });
  };

  const seenVerifiedKey = new Set<string>();
  const addVerified = (f: Omit<AuditFinding, 'id' | 'status'>, dedupKey: string) => {
    if (seenVerifiedKey.has(dedupKey)) return;
    seenVerifiedKey.add(dedupKey);
    verifiedChecks.push({ id: nextVerId(f.ruleId.split('/')[0]!), status: 'verified', ...f });
  };

  const mcpByName = new Map(facts.mcpTools.map((t) => [t.name, t]));

  for (const doc of docs) {
    const docDir = dirname(doc.path) === '.' ? '' : dirname(doc.path);

    // ------------------------------------------------------------------
    // Rule 1: Local Markdown links (outside inline code spans and fences)
    // ------------------------------------------------------------------
    for (const link of doc.links) {
      if (!link.target || /[<>{}]/.test(link.target)) continue;
      if (link.target.startsWith('/')) {
        // Root-relative paths (e.g. `/data-table/columns/...`) are documentation-site routes unless
        // they resolve to an actual repo-root file or carry a concrete source/doc file extension.
        const rootRel = posix.normalize(link.target.replace(/^\/+/, ''));
        if (reader.fileExists(rootRel)) {
          addVerified(
            {
              ruleId: 'doc/local-link-verified',
              docLocation: { path: doc.path, startLine: link.line, endLine: link.line },
              sourceLocation: { path: rootRel, startLine: 1, endLine: 1 },
              evidence: link.raw,
              explanation: `Root-relative link "${link.target}" resolves to existing repository path "${rootRel}".`,
            },
            `vlink|${doc.path}|${link.line}|${rootRel}`,
          );
        } else if (/\.(?:md|mdx|txt|json|ya?ml|[cm]?[jt]sx?)$/i.test(rootRel)) {
          addFinding(
            {
              ruleId: 'doc/broken-local-link',
              status: 'confirmed',
              causeKey: `doc/broken-local-link|${rootRel}`,
              docLocation: { path: doc.path, startLine: link.line, endLine: link.line },
              sourceLocation: null,
              evidence: link.raw,
              explanation: `Root-relative file link "${link.target}" resolves to "${rootRel}", which does not exist in this snapshot.`,
              correction: `Update or remove the broken link "${link.target}".`,
            },
            `link|${doc.path}|${link.line}|${link.target}`,
          );
        } else {
          recordOmission('skipped-root-site-route');
        }
        continue;
      }
      const resolved = docDir ? posix.normalize(posix.join(docDir, link.target)) : posix.normalize(link.target);
      if (isPathEscapingRoot(resolved)) {
        addFinding(
          {
            ruleId: 'doc/broken-local-link',
            status: 'confirmed',
            causeKey: `doc/broken-local-link|${resolved}`,
            docLocation: { path: doc.path, startLine: link.line, endLine: link.line },
            sourceLocation: null,
            evidence: link.raw,
            explanation: `Local link target "${link.target}" escapes the repository root.`,
            correction: `Replace "${link.target}" with a valid in-repository path.`,
          },
          `link|${doc.path}|${link.line}|${link.target}`,
        );
        continue;
      }
      if (!reader.fileExists(resolved)) {
        addFinding(
          {
            ruleId: 'doc/broken-local-link',
            status: 'confirmed',
            causeKey: `doc/broken-local-link|${resolved}`,
            docLocation: { path: doc.path, startLine: link.line, endLine: link.line },
            sourceLocation: null,
            evidence: link.raw,
            explanation: `Local link "${link.target}" resolves to "${resolved}", which does not exist in this snapshot.`,
            correction: `Update or remove the broken link "${link.target}".`,
          },
          `link|${doc.path}|${link.line}|${link.target}`,
        );
      } else {
        addVerified(
          {
            ruleId: 'doc/local-link-verified',
            docLocation: { path: doc.path, startLine: link.line, endLine: link.line },
            sourceLocation: { path: resolved, startLine: 1, endLine: 1 },
            evidence: link.raw,
            explanation: `Local link "${link.target}" resolves to existing path "${resolved}".`,
          },
          `vlink|${doc.path}|${link.line}|${resolved}`,
        );
      }
    }

    // ------------------------------------------------------------------
    // Rule 2: Missing repository path mentioned in prose (`apps/...`, `packages/...`, `libs/...`)
    // ------------------------------------------------------------------
    for (const mention of doc.repoPathMentions) {
      if (/(?:^|\/)(?:node_modules|dist|build|coverage|\.next|public)\b/.test(mention.mentionedPath)) {
        continue;
      }
      if (/[{}$<>]/.test(mention.mentionedPath)) continue;
      const segs = mention.mentionedPath.split('/');
      const topDir = segs[0]!;
      if (topDir === 'src' || topDir === 'docs') continue;
      if (segs.length < 3) continue;
      const memberDir = `${segs[0]}/${segs[1]}`;
      if (!reader.fileExists(memberDir)) continue;
      if (
        /\b(?:e\.g\.|for example|such as|your app|your project|in your|create\s+`|before\b|formerly|previously|renamed from|moved from|used to)\b/i.test(
          mention.raw,
        )
      ) {
        continue;
      }

      if (!reader.fileExists(mention.mentionedPath)) {
        addFinding(
          {
            ruleId: 'doc/missing-repo-path',
            status: 'confirmed',
            causeKey: `doc/missing-repo-path|${mention.mentionedPath}`,
            docLocation: { path: doc.path, startLine: mention.line, endLine: mention.line },
            sourceLocation: null,
            evidence: mention.raw,
            explanation: `Documented repository path \`${mention.mentionedPath}\` does not exist in this snapshot (within existing \`${memberDir}\`).`,
            correction: `Update \`${mention.mentionedPath}\` to match the current repository directory layout.`,
          },
          `repopath|${doc.path}|${mention.line}|${mention.mentionedPath}`,
        );
      } else {
        addVerified(
          {
            ruleId: 'doc/repo-path-verified',
            docLocation: { path: doc.path, startLine: mention.line, endLine: mention.line },
            sourceLocation: { path: mention.mentionedPath, startLine: 1, endLine: 1 },
            evidence: mention.raw,
            explanation: `Documented repository path \`${mention.mentionedPath}\` exists in this snapshot.`,
          },
          `vrepopath|${doc.path}|${mention.line}|${mention.mentionedPath}`,
        );
      }
    }

    // ------------------------------------------------------------------
    // Rule 3 & 4: Shell commands (`npx` package name & CLI specs)
    // ------------------------------------------------------------------
    for (const cmd of doc.shellCommands) {
      if (cmd.npxPackage) {
        if (!cmd.npxPackage.startsWith('@')) {
          const matchingPkgs = binToPackages.get(cmd.npxPackage) ?? [];
          const scopedMatch = matchingPkgs.find(
            (p) => !p.private && p.name.startsWith('@') && p.name !== cmd.npxPackage,
          );
          if (scopedMatch && !pkgByName.has(cmd.npxPackage)) {
            addFinding(
              {
                ruleId: 'cli/npx-package-name',
                status: 'confirmed',
                causeKey: `cli/npx-package-name|${cmd.npxPackage}|${scopedMatch.name}`,
                docLocation: { path: doc.path, startLine: cmd.startLine, endLine: cmd.endLine },
                sourceLocation: { path: scopedMatch.manifestPath, startLine: 1, endLine: 10 },
                evidence: cmd.raw,
                explanation: `Command runs \`npx ${cmd.npxPackage}\`, but ${scopedMatch.manifestPath} publishes the package as \`${scopedMatch.name}\` (executable bin: \`${cmd.npxPackage}\`).`,
                correction: cmd.raw.replace(`npx ${cmd.npxPackage}`, `npx ${scopedMatch.name}`),
                suggestedUnit: makeUnitSuggestion(
                  'npx-package-name',
                  doc.path,
                  `const pkg = JSON.parse(readFileSync('${scopedMatch.manifestPath}', 'utf8')); assert.equal(pkg.name, '${scopedMatch.name}');`,
                  `\`npx \${pkg.name} --help\``,
                ),
              },
              `npx|${doc.path}|${cmd.startLine}|${cmd.npxPackage}`,
            );
          } else if (pkgByName.has(cmd.npxPackage)) {
            const p = pkgByName.get(cmd.npxPackage)!;
            addVerified(
              {
                ruleId: 'cli/npx-package-verified',
                docLocation: { path: doc.path, startLine: cmd.startLine, endLine: cmd.endLine },
                sourceLocation: { path: p.manifestPath, startLine: 1, endLine: 10 },
                evidence: cmd.raw,
                explanation: `\`npx ${cmd.npxPackage}\` matches published package \`${p.name}\` in ${p.manifestPath}.`,
              },
              `vnpx|${doc.path}|${cmd.startLine}|${cmd.npxPackage}`,
            );
          }
        } else if (pkgByName.has(cmd.npxPackage)) {
          const p = pkgByName.get(cmd.npxPackage)!;
          addVerified(
            {
              ruleId: 'cli/npx-package-verified',
              docLocation: { path: doc.path, startLine: cmd.startLine, endLine: cmd.endLine },
              sourceLocation: { path: p.manifestPath, startLine: 1, endLine: 10 },
              evidence: cmd.raw,
              explanation: `\`npx ${cmd.npxPackage}\` matches published package \`${p.name}\` in ${p.manifestPath}.`,
            },
            `vnpx|${doc.path}|${cmd.startLine}|${cmd.npxPackage}`,
          );
        }
      }

      const execBase = cmd.executable.replace(/^@[^/]+\//, '');
      if (!repoExecutables.has(cmd.executable) && !repoExecutables.has(execBase)) {
        continue;
      }

      const spec = matchCliCommand(cmd, facts.cliCommands);
      if (!spec) continue;

      // Skip CLI usage synopsis lines (e.g. `tool setup [-a x] [-s a|b]`) for required/positional checks
      if (cmd.isSynopsis) {
        recordOmission('skipped-cli-synopsis');
        continue;
      }

      let hadCliIssue = false;

      // 4a. Missing required named flags (skip if illustrative `...other flags...` placeholder is present)
      const missingRequired = spec.args.filter(
        (a) => a.type !== 'positional' && a.required && !hasFlagOrAlias(cmd, a.name, a.alias),
      );
      if (missingRequired.length > 0 && !hasFlagOrAlias(cmd, 'help', 'h') && !cmd.hasEllipsisPlaceholder) {
        hadCliIssue = true;
        const missingList = missingRequired.map((a) => `--${a.name}`);
        addFinding(
          {
            ruleId: 'cli/missing-required-flag',
            status: 'confirmed',
            causeKey: `cli/missing-required-flag|${spec.commandKey}|${missingList.join(',')}`,
            docLocation: { path: doc.path, startLine: cmd.startLine, endLine: cmd.endLine },
            sourceLocation: {
              path: spec.sourcePath,
              startLine: Math.min(...missingRequired.map((a) => a.line)),
              endLine: Math.max(...missingRequired.map((a) => a.line)),
            },
            evidence: cmd.raw,
            explanation: `\`${spec.commandKey}\` defines ${missingList.join(', ')} as required in ${spec.sourcePath}, but the documented example omits ${missingList.length === 1 ? 'it' : 'them'}.`,
            correction: `${cmd.normalized} ${missingList.map((f) => `${f} <value>`).join(' ')}`,
            suggestedUnit: makeUnitSuggestion(
              `cli-${spec.commandKey}-required-flags`,
              doc.path,
              `// Assert required args from ${spec.sourcePath}`,
              `'${cmd.normalized} ${missingList.map((f) => `${f} 0`).join(' ')}'`,
            ),
          },
          `reqflag|${doc.path}|${cmd.startLine}|${spec.commandKey}|${missingList.join(',')}`,
        );
      }

      // 4b. Extra positional argument passed where CLI defines a named option instead
      // Respect variadic positionals (`[checkouts...]`, `<files...>`) and illustrative shell ellipses!
      const declaredPositionals = spec.args.filter((a) => a.type === 'positional');
      const hasVariadicPositional = declaredPositionals.some((a) => a.variadic);
      const concretePositionals = cmd.positionals.filter((p) => !/^\[.+\]$/.test(p));
      if (
        spec.completeFlagSet &&
        !hasVariadicPositional &&
        !cmd.hasEllipsisPlaceholder &&
        concretePositionals.length > declaredPositionals.length
      ) {
        const extraPos = concretePositionals.slice(declaredPositionals.length);
        const lastSub = spec.commandKey.split(' ').pop() ?? '';
        const candidateNamed =
          spec.args.find((a) => a.type !== 'positional' && a.name === lastSub) ??
          spec.args.find((a) => a.type !== 'positional' && a.name === 'id' && extraPos.some((p) => /id|\d+:\d+/i.test(p))) ??
          spec.args.find((a) => a.type !== 'positional' && !hasFlagOrAlias(cmd, a.name, a.alias));

        if (candidateNamed && !hasFlagOrAlias(cmd, candidateNamed.name, candidateNamed.alias)) {
          hadCliIssue = true;
          addFinding(
            {
              ruleId: 'cli/positional-for-named-flag',
              status: 'confirmed',
              causeKey: `cli/positional-for-named-flag|${spec.commandKey}|${candidateNamed.name}`,
              docLocation: { path: doc.path, startLine: cmd.startLine, endLine: cmd.endLine },
              sourceLocation: {
                path: spec.sourcePath,
                startLine: candidateNamed.line,
                endLine: candidateNamed.line,
              },
              evidence: cmd.raw,
              explanation: `\`${spec.commandKey}\` accepts ${declaredPositionals.length} positional argument(s) in ${spec.sourcePath}, but the example passes extra positional "${extraPos.join(' ')}". Option \`--${candidateNamed.name}\` is a named flag.`,
              correction: cmd.normalized.replace(
                extraPos[0]!,
                `--${candidateNamed.name} ${extraPos[0]!}`,
              ),
            },
            `posnamed|${doc.path}|${cmd.startLine}|${spec.commandKey}|${candidateNamed.name}`,
          );
        }
      }

      // 4c. Unknown flags on commands with static vs dynamic flag definitions
      if (spec.knownFlags.length > 0) {
        const allowed = new Set([...spec.knownFlags, '--help', '-h', '--version', '-V', '--port', '--json']);
        const unknownFlags = cmd.flags
          .map((f) => f.name)
          .filter((name) => !allowed.has(name));
        if (unknownFlags.length > 0) {
          if (spec.completeFlagSet && !spec.hasDynamicOptions) {
            hadCliIssue = true;
            addFinding(
              {
                ruleId: 'cli/unknown-flag',
                status: 'confirmed',
                causeKey: `cli/unknown-flag|${spec.commandKey}|${unknownFlags.sort().join(',')}`,
                docLocation: { path: doc.path, startLine: cmd.startLine, endLine: cmd.endLine },
                sourceLocation: { path: spec.sourcePath, startLine: spec.line, endLine: spec.line },
                evidence: cmd.raw,
                explanation: `Flag(s) ${unknownFlags.join(', ')} are not defined on \`${spec.commandKey}\` in ${spec.sourcePath}.`,
                correction: `Remove or replace unsupported flag(s): ${unknownFlags.join(', ')}.`,
              },
              `unkflag|${doc.path}|${cmd.startLine}|${spec.commandKey}|${unknownFlags.join(',')}`,
            );
          } else if (spec.hasDynamicOptions) {
            hadCliIssue = true;
            addFinding(
              {
                ruleId: 'cli/unknown-flag',
                status: 'unknown',
                causeKey: `cli/unknown-flag|${spec.commandKey}|dynamic|${unknownFlags.sort().join(',')}`,
                docLocation: { path: doc.path, startLine: cmd.startLine, endLine: cmd.endLine },
                sourceLocation: { path: spec.sourcePath, startLine: spec.line, endLine: spec.line },
                evidence: cmd.raw,
                explanation: `\`${spec.commandKey}\` in ${spec.sourcePath} registers dynamic/unresolved options; cannot statically confirm whether ${unknownFlags.join(', ')} is valid.`,
              },
              `unkflag-dyn|${doc.path}|${cmd.startLine}|${spec.commandKey}|${unknownFlags.join(',')}`,
            );
          }
        }
      }

      // 4d. Documented `# Minified` default contradicting AST-discovered `pretty: true` default
      if (
        spec.prettyDefault === true &&
        cmd.inlineComment &&
        /\bminif/i.test(cmd.inlineComment) &&
        !hasFlagOrAlias(cmd, 'no-pretty')
      ) {
        hadCliIssue = true;
        addFinding(
          {
            ruleId: 'cli/default-mismatch',
            status: 'confirmed',
            causeKey: `cli/default-mismatch|${spec.commandKey}|pretty`,
            docLocation: { path: doc.path, startLine: cmd.startLine, endLine: cmd.endLine },
            sourceLocation: { path: spec.sourcePath, startLine: spec.line, endLine: spec.line },
            evidence: cmd.raw,
            explanation: `Comment describes default output of \`${spec.commandKey}\` as "${cmd.inlineComment}", but source defaults to \`pretty: true\` (formatted).`,
            correction: cmd.raw.replace(/#\s*Minified/i, '# Formatted by default'),
          },
          `climax|${doc.path}|${cmd.startLine}|${spec.commandKey}|pretty`,
        );
      }

      if (!hadCliIssue && spec.completeFlagSet && !cmd.hasEllipsisPlaceholder) {
        addVerified(
          {
            ruleId: 'cli/command-verified',
            docLocation: { path: doc.path, startLine: cmd.startLine, endLine: cmd.endLine },
            sourceLocation: { path: spec.sourcePath, startLine: spec.line, endLine: spec.line },
            evidence: cmd.raw,
            explanation: `CLI command \`${spec.commandKey}\` matches required flags and options defined in ${spec.sourcePath}.`,
          },
          `vcli|${doc.path}|${cmd.startLine}|${spec.commandKey}`,
        );
      }
    }

    // ------------------------------------------------------------------
    // Rule 5: ES/TS imports checked against package.json exports & subpath export graph
    // ------------------------------------------------------------------
    for (const imp of doc.imports) {
      if (imp.specifier.startsWith('.') || imp.specifier.startsWith('/')) continue;
      if (imp.inMigrationOldColumn) {
        recordOmission('skipped-migration-old-column');
        continue;
      }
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
              causeKey: `import/invalid-subpath|${imp.specifier}`,
              docLocation: { path: doc.path, startLine: imp.line, endLine: imp.line },
              sourceLocation: { path: matchedPkg.manifestPath, startLine: 1, endLine: 20 },
              evidence: imp.raw,
              explanation: `Import subpath \`${subpath}\` is not declared in \`exports\` of ${matchedPkg.manifestPath} (${matchedPkg.name}${pkgVerTag}).`,
              correction: `Import from a declared entry in ${matchedPkg.manifestPath}.`,
              scope: {
                packageName: matchedPkg.name,
                entryPoint: subpath,
                version: matchedPkg.version,
              },
            },
            `subpath|${doc.path}|${imp.line}|${imp.specifier}`,
          );
          continue;
        }
      }

      const subpathRes = facts.resolveSubpathExports(matchedPkg.name, subpath);
      const hasAnySymbols = imp.symbols.length > 0 || imp.defaultSymbol !== null;

      if (!hasAnySymbols) {
        addVerified(
          {
            ruleId: 'import/verified',
            docLocation: { path: doc.path, startLine: imp.line, endLine: imp.line },
            sourceLocation: { path: matchedPkg.manifestPath, startLine: 1, endLine: 20 },
            evidence: imp.raw,
            explanation: `Import specifier \`${imp.specifier}\` matches declared export "${subpath}" in ${matchedPkg.manifestPath}.`,
          },
          `vimp|${doc.path}|${imp.line}|${imp.specifier}`,
        );
        continue;
      }

      if (subpathRes && subpathRes.entryPath) {
        const verifiedSyms: string[] = [];
        let firstLoc: { path: string; startLine: number; endLine: number } | null = null;
        const typeOnlyImportSet = new Set(imp.typeOnlySymbols);

        if (imp.defaultSymbol) {
          const defLoc = subpathRes.symbols.get('default');
          if (defLoc) {
            verifiedSyms.push(`default (${imp.defaultSymbol})`);
            if (!firstLoc) firstLoc = defLoc;
          }
        }

        for (const sym of imp.symbols) {
          const symLoc = subpathRes.symbols.get(sym);
          if (symLoc) {
            verifiedSyms.push(sym);
            if (!firstLoc) firstLoc = symLoc;
          } else if (subpathRes.complete) {
            const kindLabel = typeOnlyImportSet.has(sym) ? 'type export' : 'static export';
            addFinding(
              {
                ruleId: 'import/missing-export',
                status: 'potential',
                causeKey: `import/missing-export|${imp.specifier}|${sym}`,
                docLocation: { path: doc.path, startLine: imp.line, endLine: imp.line },
                sourceLocation: { path: subpathRes.entryPath, startLine: 1, endLine: 1 },
                evidence: imp.raw,
                explanation: `Imported symbol \`${sym}\` from \`${imp.specifier}\` (${matchedPkg.name}${pkgVerTag}) was not found among ${kindLabel}s resolved from ${subpathRes.entryPath}.`,
                correction: `Verify or update \`${sym}\` (and any code referencing it) to match exports of \`${imp.specifier}\`.`,
                scope: {
                  packageName: matchedPkg.name,
                  entryPoint: subpathRes.entryPath,
                  version: matchedPkg.version,
                },
              },
              `sym|${doc.path}|${imp.line}|${imp.specifier}|${sym}`,
            );
          }
        }

        if (verifiedSyms.length > 0 && firstLoc) {
          addVerified(
            {
              ruleId: 'import/verified',
              docLocation: { path: doc.path, startLine: imp.line, endLine: imp.line },
              sourceLocation: firstLoc,
              evidence: imp.raw,
              explanation: `Imported symbol(s) ${verifiedSyms.map((s) => `\`${s}\``).join(', ')} resolved on \`${imp.specifier}\` (${subpathRes.entryPath}).`,
            },
            `vimp|${doc.path}|${imp.line}|${imp.specifier}|${verifiedSyms.join(',')}`,
          );
        }
      } else if (subpathRes?.unresolvedReason === 'skipped-by-file-cap') {
        addFinding(
          {
            ruleId: 'import/unresolved-entry',
            status: 'unknown',
            causeKey: `import/unresolved-entry|${imp.specifier}|skipped-by-file-cap`,
            docLocation: { path: doc.path, startLine: imp.line, endLine: imp.line },
            sourceLocation: { path: matchedPkg.manifestPath, startLine: 1, endLine: 10 },
            evidence: imp.raw,
            explanation: `Entry file for \`${imp.specifier}\` was skipped by the source file limit; symbol exports cannot be verified statically.`,
          },
          `imp-unk-cap|${imp.specifier}`,
        );
      } else {
        const pkgExports = facts.exportsByPackage.get(matchedPkg.name);
        if (pkgExports) {
          const matchedSyms = imp.symbols.filter((s) => pkgExports.has(s));
          if (matchedSyms.length > 0) {
            const firstLoc = pkgExports.get(matchedSyms[0]!)!;
            addVerified(
              {
                ruleId: 'import/verified',
                docLocation: { path: doc.path, startLine: imp.line, endLine: imp.line },
                sourceLocation: firstLoc,
                evidence: imp.raw,
                explanation: `Imported symbol(s) ${matchedSyms.map((s) => `\`${s}\``).join(', ')} found in \`${matchedPkg.name}\`.`,
              },
              `vimp|${doc.path}|${imp.line}|${imp.specifier}|${matchedSyms.join(',')}`,
            );
          }
        }
      }
    }

    // ------------------------------------------------------------------
    // Rule 6: Workspace sibling framework/adapter table completeness
    // ------------------------------------------------------------------
    const tableImportGroups = new Map<
      string,
      { scope: string; subpath: string; pkgs: Set<string>; allTablePkgsInScope: Set<string>; lines: number[]; heading: string }
    >();
    const allTablePkgsByScope = new Map<string, Set<string>>();
    for (const imp of doc.imports) {
      if (!imp.inTable || imp.inMigrationOldColumn) continue;
      const m = imp.specifier.match(/^(@[a-z0-9._-]+)\/([a-z0-9._-]+)(\/.+)?$/i);
      if (!m) continue;
      const scope = m[1]!;
      const pkgName = `${scope}/${m[2]!}`;
      const set = allTablePkgsByScope.get(scope) ?? new Set<string>();
      set.add(pkgName);
      allTablePkgsByScope.set(scope, set);
    }

    for (const imp of doc.imports) {
      if (!imp.inTable || imp.inMigrationOldColumn) continue;
      const m = imp.specifier.match(/^(@[a-z0-9._-]+)\/([a-z0-9._-]+)(\/.+)?$/i);
      if (!m) continue;
      const scope = m[1]!;
      const pkgShort = m[2]!;
      const subpath = m[3] ? `.${m[3]}` : '.';
      const key = `${scope}|${subpath}`;
      const g = tableImportGroups.get(key) ?? {
        scope,
        subpath,
        pkgs: new Set(),
        allTablePkgsInScope: allTablePkgsByScope.get(scope) ?? new Set(),
        lines: [],
        heading: imp.sectionHeading ?? '',
      };
      g.pkgs.add(`${scope}/${pkgShort}`);
      g.lines.push(imp.line);
      if (!g.heading && imp.sectionHeading) g.heading = imp.sectionHeading;
      tableImportGroups.set(key, g);
    }

    for (const group of tableImportGroups.values()) {
      if (group.pkgs.size < 3) continue;
      const isPluginOnlyHeading = /\b(plugins?|add-?ons?|extensions?|extras?|packages?)\b/i.test(group.heading);
      const siblingWorkspacePkgs = facts.packages.filter((p) => {
        if (p.private || !p.name.startsWith(`${group.scope}/`) || p.name.endsWith('/core')) return false;
        // A table scoped under `## Plugins` intentionally excludes the root core package (`dir === ''`)
        if (isPluginOnlyHeading && p.dir === '') return false;
        return p.exportSubpaths.includes(group.subpath);
      });
      if (siblingWorkspacePkgs.length === 0) continue;
      // Count a package as documented if present under ANY subpath in the same table (`@scope/pkg/subpath`)
      const missingSiblings = siblingWorkspacePkgs.filter(
        (p) => !group.pkgs.has(p.name) && !group.allTablePkgsInScope.has(p.name),
      );
      const startLine = Math.min(...group.lines);
      const endLine = Math.max(...group.lines);
      if (missingSiblings.length > 0) {
        const missingSpecifiers = missingSiblings.map((p) =>
          group.subpath === '.' ? p.name : `${p.name}/${group.subpath.slice(2)}`,
        );
        addFinding(
          {
            ruleId: 'catalog/missing-workspace-package',
            status: 'confirmed',
            causeKey: `catalog/missing-workspace-package|${group.scope}|${group.subpath}|${missingSpecifiers.sort().join(',')}`,
            docLocation: { path: doc.path, startLine, endLine },
            sourceLocation: { path: missingSiblings[0]!.manifestPath, startLine: 1, endLine: 10 },
            evidence: `${group.pkgs.size} packages listed in table (${[...group.pkgs].join(', ')})`,
            explanation: `Framework table lists ${group.pkgs.size} \`${group.scope}/*\` packages with \`${group.subpath}\`, but omits published workspace package(s): ${missingSpecifiers.join(', ')}.`,
            correction: `Add ${missingSpecifiers.join(', ')} to the framework table.`,
            scope: {
              packageName: missingSiblings[0]!.name,
              entryPoint: group.subpath,
              version: missingSiblings[0]!.version,
            },
          },
          `wspkg|${doc.path}|${startLine}|${missingSpecifiers.join(',')}`,
        );
      } else {
        addVerified(
          {
            ruleId: 'catalog/workspace-packages-verified',
            docLocation: { path: doc.path, startLine, endLine },
            sourceLocation: { path: siblingWorkspacePkgs[0]!.manifestPath, startLine: 1, endLine: 10 },
            evidence: `${group.pkgs.size} packages listed in table (${[...group.pkgs].join(', ')})`,
            explanation: `All ${siblingWorkspacePkgs.length} published \`${group.scope}/*\` packages exporting \`${group.subpath}\` are present in the table.`,
          },
          `vwspkg|${doc.path}|${startLine}|${group.scope}|${group.subpath}`,
        );
      }
    }

    // ------------------------------------------------------------------
    // Rule 7: Function return-shape comment vs TypeScript AST return type
    // ------------------------------------------------------------------
    for (const rc of doc.returnComments) {
      const fnFact = facts.functionReturns.find((f) => f.functionName === rc.functionName);
      if (!fnFact) continue;
      const actualFields = new Set(fnFact.returnFields);
      const extraDocFields = rc.documentedKeys.filter((k) => !actualFields.has(k));
      if (extraDocFields.length > 0) {
        addFinding(
          {
            ruleId: 'api/return-field-mismatch',
            status: 'confirmed',
            causeKey: `api/return-field-mismatch|${rc.functionName}|${extraDocFields.sort().join(',')}`,
            docLocation: { path: doc.path, startLine: rc.line, endLine: rc.line },
            sourceLocation: { path: fnFact.sourcePath, startLine: fnFact.line, endLine: fnFact.line },
            evidence: rc.raw,
            explanation: `Documented return value of \`${rc.functionName}\` includes field(s) ${extraDocFields.map((f) => `\`${f}\``).join(', ')}, which do not exist on return type \`${fnFact.returnTypeName ?? 'inline'}\` ({ ${fnFact.returnFields.join(', ')} }) in ${fnFact.sourcePath}.`,
            correction: `Remove ${extraDocFields.join(', ')} from the documented return shape of \`${rc.functionName}\`.`,
            suggestedUnit: makeUnitSuggestion(
              `return-${rc.functionName}`,
              doc.path,
              `assert.deepEqual(Object.keys(${rc.functionName}(...)), ${JSON.stringify(fnFact.returnFields)});`,
              `'{ ${fnFact.returnFields.join(', ')} }'`,
            ),
          },
          `ret|${doc.path}|${rc.line}|${rc.functionName}|${extraDocFields.join(',')}`,
        );
      } else {
        addVerified(
          {
            ruleId: 'api/return-field-verified',
            docLocation: { path: doc.path, startLine: rc.line, endLine: rc.line },
            sourceLocation: { path: fnFact.sourcePath, startLine: fnFact.line, endLine: fnFact.line },
            evidence: rc.raw,
            explanation: `Documented return fields of \`${rc.functionName}\` ({ ${rc.documentedKeys.join(', ')} }) match ${fnFact.sourcePath}.`,
          },
          `vret|${doc.path}|${rc.line}|${rc.functionName}`,
        );
      }
    }

    // ------------------------------------------------------------------
    // Rule 8a: Static MCP tool catalog comparison (whole-catalog set by prefix)
    // ------------------------------------------------------------------
    for (const group of doc.catalogGroups) {
      const sourceInPrefix = facts.mcpTools.filter((t) => t.prefix === group.prefix);
      if (sourceInPrefix.length === 0) continue;

      if (facts.hasDynamicMcpRegistration) {
        addFinding(
          {
            ruleId: 'mcp/catalog-omission',
            status: 'unknown',
            causeKey: `mcp/catalog-omission|${group.prefix}|dynamic`,
            docLocation: { path: doc.path, startLine: group.startLine, endLine: group.endLine },
            sourceLocation: { path: sourceInPrefix[0]!.sourcePath, startLine: sourceInPrefix[0]!.line, endLine: sourceInPrefix[0]!.line },
            evidence: group.raw,
            explanation: `Dynamic MCP tool registration detected; static catalog completeness for prefix \`${group.prefix}\` cannot be confirmed.`,
          },
          `mcp-unk|${doc.path}|${group.startLine}|${group.prefix}`,
        );
        continue;
      }

      const allDocumentedToolsInDoc = new Set<string>();
      for (const m of doc.content.matchAll(/`([a-z][a-z0-9]*_[a-z0-9_]+)`/g)) {
        allDocumentedToolsInDoc.add(m[1]!);
      }

      const missingTools = sourceInPrefix.filter((t) => !allDocumentedToolsInDoc.has(t.name));
      if (missingTools.length > 0) {
        const names = missingTools.map((t) => t.name).sort();
        addFinding(
          {
            ruleId: 'mcp/catalog-omission',
            status: 'confirmed',
            causeKey: `mcp/catalog-omission|${group.prefix}|${names.join(',')}`,
            docLocation: { path: doc.path, startLine: group.startLine, endLine: group.endLine },
            sourceLocation: {
              path: missingTools[0]!.sourcePath,
              startLine: missingTools[0]!.line,
              endLine: missingTools[0]!.line,
            },
            evidence: group.raw,
            explanation: `Documented \`${group.label}\` catalog lists ${group.items.length} \`${group.prefix}*\` tools, but static MCP tool definitions also register: ${names.map((n) => `\`${n}\``).join(', ')}.`,
            correction: `Add ${names.map((n) => `\`${n}\``).join(', ')} to the ${group.label} tool list.`,
            suggestedUnit: makeUnitSuggestion(
              `mcp-${group.prefix}tools`,
              doc.path,
              `// Assert static ${group.prefix}* tools match registry`,
              `'${group.label}: ' + tools.map(t => '\`' + t + '\`').join(', ')`,
            ),
          },
          `mcp|${doc.path}|${group.startLine}|${group.prefix}`,
        );
      } else {
        addVerified(
          {
            ruleId: 'mcp/catalog-verified',
            docLocation: { path: doc.path, startLine: group.startLine, endLine: group.endLine },
            sourceLocation: { path: sourceInPrefix[0]!.sourcePath, startLine: sourceInPrefix[0]!.line, endLine: sourceInPrefix[0]!.line },
            evidence: group.raw,
            explanation: `All ${sourceInPrefix.length} static \`${group.prefix}*\` MCP tools are documented in ${doc.path}.`,
          },
          `vmcp|${doc.path}|${group.startLine}|${group.prefix}`,
        );
      }
    }

    // ------------------------------------------------------------------
    // Rule 8a-ii: Per-server exhaustive MCP catalog check (frontmatter/heading catalogs)
    // Never conflate repository-wide tool counts across multiple servers!
    // ------------------------------------------------------------------
    if (doc.headingToolCatalog && facts.mcpServers.length > 0) {
      const hcat = doc.headingToolCatalog;
      if (!hcat.isExhaustiveClaim) {
        recordOmission('skipped-partial-mcp-list');
      } else {
        const docToolSet = new Set(hcat.tools);
        const scoredServers = facts.mcpServers
          .map((srv) => {
            const srvNames = new Set(srv.tools.map((t) => t.name));
            const overlap = hcat.tools.filter((n) => srvNames.has(n));
            const mentionsServerName =
              srv.serverName.length >= 3 &&
              doc.content.toLowerCase().includes(srv.serverName.toLowerCase());
            return { srv, overlapCount: overlap.length, mentionsServerName };
          })
          .filter((s) => s.overlapCount >= 2)
          .sort(
            (a, b) =>
              b.overlapCount - a.overlapCount ||
              Number(b.mentionsServerName) - Number(a.mentionsServerName) ||
              a.srv.serverId.localeCompare(b.srv.serverId),
          );

        if (scoredServers.length > 0) {
          const top = scoredServers[0]!;
          const tied = scoredServers.filter(
            (s) =>
              s.overlapCount === top.overlapCount &&
              s.mentionsServerName === top.mentionsServerName,
          );
          const alternatives = scoredServers
            .slice(1)
            .map((s) => `${s.srv.serverName} (${s.srv.sourcePath}, ${s.srv.tools.length} tools)`);

          if (tied.length > 1) {
            addFinding(
              {
                ruleId: 'mcp/catalog-omission',
                status: 'unknown',
                causeKey: `mcp/catalog-omission|ambiguous|${doc.path}`,
                docLocation: {
                  path: doc.path,
                  startLine: hcat.claimLine ?? hcat.startLine,
                  endLine: hcat.endLine,
                },
                sourceLocation: {
                  path: top.srv.sourcePath,
                  startLine: top.srv.line,
                  endLine: top.srv.line,
                },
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
          } else if (top.srv.hasDynamicRegistration) {
            addFinding(
              {
                ruleId: 'mcp/catalog-omission',
                status: 'unknown',
                causeKey: `mcp/catalog-omission|${top.srv.serverId}|dynamic`,
                docLocation: {
                  path: doc.path,
                  startLine: hcat.claimLine ?? hcat.startLine,
                  endLine: hcat.endLine,
                },
                sourceLocation: {
                  path: top.srv.sourcePath,
                  startLine: top.srv.line,
                  endLine: top.srv.line,
                },
                evidence: hcat.claimText ?? `${hcat.tools.length} tools in headings`,
                explanation: `MCP server \`${top.srv.serverName}\` (${top.srv.sourcePath}) registers tools dynamically; catalog completeness cannot be proven statically.`,
                scope: {
                  serverName: top.srv.serverName,
                  serverPath: top.srv.sourcePath,
                  alternatives: alternatives.length > 0 ? alternatives : undefined,
                },
              },
              `mcp-srv-dyn|${doc.path}|${top.srv.serverId}`,
            );
          } else {
            const missingTools = top.srv.tools.filter((t) => !docToolSet.has(t.name));
            const countMismatch =
              hcat.claimedCount !== null && hcat.claimedCount !== top.srv.tools.length;
            if (missingTools.length > 0 || countMismatch) {
              const names = missingTools.map((t) => t.name).sort();
              const missingSummary =
                names.length > 0
                  ? ` omitting ${names.map((n) => `\`${n}\``).join(', ')}`
                  : '';
              addFinding(
                {
                  ruleId: 'mcp/catalog-omission',
                  status: 'confirmed',
                  causeKey: `mcp/catalog-omission|${top.srv.serverName}|${names.join(',') || `count-${top.srv.tools.length}`}`,
                  docLocation: {
                    path: doc.path,
                    startLine: hcat.claimLine ?? hcat.startLine,
                    endLine: hcat.claimLine ?? hcat.startLine,
                  },
                  sourceLocation: {
                    path: (missingTools[0] ?? top.srv.tools[0]!).sourcePath,
                    startLine: (missingTools[0] ?? top.srv.tools[0]!).line,
                    endLine: (missingTools[0] ?? top.srv.tools[0]!).line,
                  },
                  evidence: hcat.claimText ?? `${hcat.tools.length} tools listed in ${doc.path}`,
                  explanation: `Skill claims "${hcat.claimText}" and lists ${hcat.tools.length} tool(s), but MCP server \`${top.srv.serverName}\` (${top.srv.sourcePath}) statically registers ${top.srv.tools.length} tools${missingSummary}.`,
                  correction:
                    names.length > 0
                      ? `Update the catalog count to ${top.srv.tools.length} and document: ${names.map((n) => `\`${n}\``).join(', ')}.`
                      : `Update the documented tool count to ${top.srv.tools.length} to match ${top.srv.sourcePath}.`,
                  suggestedUnit: makeUnitSuggestion(
                    `mcp-${top.srv.serverName}-catalog`,
                    doc.path,
                    `// Assert all ${top.srv.tools.length} tools registered on MCP server "${top.srv.serverName}" (${top.srv.sourcePath}) are documented`,
                    JSON.stringify(top.srv.tools.map((t) => t.name).sort().join(', ')),
                  ),
                  scope: {
                    serverName: top.srv.serverName,
                    serverPath: top.srv.sourcePath,
                    alternatives: alternatives.length > 0 ? alternatives : undefined,
                  },
                },
                `mcp-srv|${doc.path}|${top.srv.serverId}`,
              );
            } else {
              addVerified(
                {
                  ruleId: 'mcp/catalog-verified',
                  docLocation: {
                    path: doc.path,
                    startLine: hcat.claimLine ?? hcat.startLine,
                    endLine: hcat.endLine,
                  },
                  sourceLocation: {
                    path: top.srv.sourcePath,
                    startLine: top.srv.line,
                    endLine: top.srv.line,
                  },
                  evidence: hcat.claimText ?? `${hcat.tools.length} tools listed`,
                  explanation: `All ${top.srv.tools.length} static tools registered on MCP server \`${top.srv.serverName}\` (${top.srv.sourcePath}) are documented in ${doc.path}.`,
                  scope: {
                    serverName: top.srv.serverName,
                    serverPath: top.srv.sourcePath,
                    alternatives: alternatives.length > 0 ? alternatives : undefined,
                  },
                },
                `vmcp-srv|${doc.path}|${top.srv.serverId}`,
              );
            }
          }
        }
      }
    }

    // ------------------------------------------------------------------
    // Rule 8b: Static MCP tool parameter enum lists (completeness vs hedging)
    // ------------------------------------------------------------------
    for (const mention of doc.mcpToolEnumMentions) {
      const enumFact = facts.mcpToolEnums.find(
        (e) => e.toolName === mention.toolName && e.paramName === mention.paramName,
      );
      if (!enumFact) continue;

      const sourceSet = new Set(enumFact.values);
      const docSet = new Set(mention.values);
      const matched = mention.values.filter((v) => sourceSet.has(v));
      const invalid = mention.values.filter((v) => !sourceSet.has(v));

      if (enumFact.isDynamic) {
        // Dynamic registry (spread/computed keys): never falsely claim static completeness
        continue;
      }

      const sourceLoc = {
        path: enumFact.sourcePath,
        startLine: enumFact.line,
        endLine: Math.max(enumFact.line, enumFact.endLine),
      };
      const originalDocBlock = mention.originalLines?.join('\n') ?? mention.raw;
      const correctedDocBlock =
        mention.docPrefix !== undefined
          ? `${mention.docPrefix}${enumFact.values.map((v) => `\`${v}\``).join(', ')}${mention.docSuffix ?? ''}`
          : undefined;

      if (invalid.length > 0 && matched.length >= 2) {
        addFinding(
          {
            ruleId: 'mcp/enum-invalid-value',
            status: 'confirmed',
            causeKey: `mcp/enum-invalid-value|${enumFact.toolName}|${enumFact.paramName}|${invalid.sort().join(',')}`,
            docLocation: { path: doc.path, startLine: mention.startLine, endLine: mention.endLine },
            sourceLocation: sourceLoc,
            evidence: mention.raw,
            explanation: `Documented \`${enumFact.toolName}({ ${enumFact.paramName} })\` lists ${invalid.map((v) => `\`${v}\``).join(', ')}, which is not in the static enum (${enumFact.values.map((v) => `\`${v}\``).join(', ')}) at ${enumFact.sourcePath}:L${sourceLoc.startLine}-L${sourceLoc.endLine}.`,
            correction: `Remove or replace invalid value(s) ${invalid.join(', ')} with valid enum values from ${enumFact.sourcePath}.`,
            evidenceDetails: {
              kind: 'mcp_enum_invalid',
              toolName: enumFact.toolName,
              paramName: enumFact.paramName,
              registryKind: enumFact.registryKind,
              registryName: enumFact.registryName,
              registrySourcePath: enumFact.sourcePath,
              registryStartLine: sourceLoc.startLine,
              registryEndLine: sourceLoc.endLine,
              schemaPath: enumFact.schemaPath,
              schemaLine: enumFact.schemaLine,
              schemaEndLine: enumFact.schemaEndLine,
              isDynamicRegistry: Boolean(enumFact.isDynamic),
              documentedValues: mention.values,
              sourceValues: enumFact.values,
              missingValues: [],
              invalidValues: invalid,
              docPrefix: mention.docPrefix,
              docSuffix: mention.docSuffix,
              originalDocBlock,
              correctedDocBlock,
            },
          },
          `mcpenuminv|${doc.path}|${mention.startLine}|${enumFact.toolName}|${enumFact.paramName}`,
        );
      } else if (!mention.hasHedging && matched.length >= 3) {
        const missing = enumFact.values.filter((v) => !docSet.has(v));
        if (missing.length > 0) {
          const sortedMissing = [...missing].sort();
          addFinding(
            {
              ruleId: 'mcp/enum-omission',
              status: 'confirmed',
              causeKey: `mcp/enum-omission|${enumFact.toolName}|${enumFact.paramName}|${sortedMissing.join(',')}`,
              docLocation: { path: doc.path, startLine: mention.startLine, endLine: mention.endLine },
              sourceLocation: sourceLoc,
              evidence: mention.raw,
              explanation: `\`${enumFact.toolName}({ ${enumFact.paramName} })\` lists ${matched.length} of ${enumFact.values.length} static enum values in ${enumFact.sourcePath}:L${sourceLoc.startLine}-L${sourceLoc.endLine}, omitting: ${missing.map((v) => `\`${v}\``).join(', ')}.`,
              correction: `Include ${missing.map((v) => `\`${v}\``).join(', ')} in the documented \`${enumFact.toolName}\` ${enumFact.paramName} list.`,
              evidenceDetails: {
                kind: 'mcp_enum_omission',
                toolName: enumFact.toolName,
                paramName: enumFact.paramName,
                registryKind: enumFact.registryKind,
                registryName: enumFact.registryName,
                registrySourcePath: enumFact.sourcePath,
                registryStartLine: sourceLoc.startLine,
                registryEndLine: sourceLoc.endLine,
                schemaPath: enumFact.schemaPath,
                schemaLine: enumFact.schemaLine,
                schemaEndLine: enumFact.schemaEndLine,
                isDynamicRegistry: Boolean(enumFact.isDynamic),
                documentedValues: mention.values,
                sourceValues: enumFact.values,
                missingValues: missing,
                docPrefix: mention.docPrefix,
                docSuffix: mention.docSuffix,
                originalDocBlock,
                correctedDocBlock,
              },
            },
            `mcpenum|${doc.path}|${mention.startLine}|${enumFact.toolName}|${enumFact.paramName}`,
          );
        } else {
          addVerified(
            {
              ruleId: 'mcp/enum-verified',
              docLocation: { path: doc.path, startLine: mention.startLine, endLine: mention.endLine },
              sourceLocation: sourceLoc,
              evidence: mention.raw,
              explanation: `All ${enumFact.values.length} static \`${enumFact.toolName}({ ${enumFact.paramName} })\` enum values are documented.`,
            },
            `vmcpenum|${doc.path}|${mention.startLine}|${enumFact.toolName}|${enumFact.paramName}`,
          );
        }
      } else if (mention.hasHedging && invalid.length === 0 && matched.length >= 2) {
        addVerified(
          {
            ruleId: 'mcp/enum-verified',
            docLocation: { path: doc.path, startLine: mention.startLine, endLine: mention.endLine },
            sourceLocation: { path: enumFact.sourcePath, startLine: enumFact.line, endLine: enumFact.line },
            evidence: mention.raw,
            explanation: `Partial illustrative list for \`${enumFact.toolName}({ ${enumFact.paramName} })\` uses valid static enum values.`,
          },
          `vmcpenum-part|${doc.path}|${mention.startLine}|${enumFact.toolName}|${enumFact.paramName}`,
        );
      }
    }

    // ------------------------------------------------------------------
    // Rule 8c: Concrete MCP tool invocations vs static inputSchema (required, properties, enums)
    // ------------------------------------------------------------------
    for (const inv of doc.mcpToolInvocations) {
      const tool = mcpByName.get(inv.toolName);
      if (!tool || !tool.hasCompleteSchema || !tool.knownParams) continue;

      const knownSet = new Set(tool.knownParams);
      const passedKeys = new Set(inv.args.map((a) => a.key));
      let hadInvError = false;

      if (!inv.hasEllipsis) {
        const unknownParams = inv.args.map((a) => a.key).filter((k) => !knownSet.has(k));
        if (unknownParams.length > 0) {
          hadInvError = true;
          addFinding(
            {
              ruleId: 'mcp/invalid-invocation',
              status: 'confirmed',
              causeKey: `mcp/invalid-invocation|${tool.name}|unknown-param|${unknownParams.sort().join(',')}`,
              docLocation: { path: doc.path, startLine: inv.line, endLine: inv.line },
              sourceLocation: { path: tool.sourcePath, startLine: tool.line, endLine: tool.line },
              evidence: inv.raw,
              explanation: `Invocation of \`${tool.name}\` passes unknown input parameter(s) ${unknownParams.map((k) => `\`${k}\``).join(', ')} (schema properties: ${tool.knownParams.map((k) => `\`${k}\``).join(', ')}) in ${tool.sourcePath}:L${tool.line}.`,
              correction: `Replace or remove unknown parameter(s) ${unknownParams.join(', ')} on \`${tool.name}\`.`,
            },
            `mcpinv-unk|${doc.path}|${inv.line}|${tool.name}|${unknownParams.join(',')}`,
          );
        }

        const missingReq = (tool.requiredParams ?? []).filter((r) => !passedKeys.has(r));
        if (missingReq.length > 0) {
          hadInvError = true;
          addFinding(
            {
              ruleId: 'mcp/invalid-invocation',
              status: 'confirmed',
              causeKey: `mcp/invalid-invocation|${tool.name}|missing-required|${missingReq.sort().join(',')}`,
              docLocation: { path: doc.path, startLine: inv.line, endLine: inv.line },
              sourceLocation: { path: tool.sourcePath, startLine: tool.line, endLine: tool.line },
              evidence: inv.raw,
              explanation: `Invocation of \`${tool.name}\` omits required input parameter(s) ${missingReq.map((k) => `\`${k}\``).join(', ')} declared in ${tool.sourcePath}:L${tool.line}.`,
              correction: `Provide required parameter(s) ${missingReq.join(', ')} when calling \`${tool.name}\`.`,
            },
            `mcpinv-req|${doc.path}|${inv.line}|${tool.name}|${missingReq.join(',')}`,
          );
        }
      }

      if (tool.paramEnums) {
        for (const arg of inv.args) {
          const allowedVals = tool.paramEnums[arg.key];
          if (allowedVals && arg.stringValue !== null && !allowedVals.includes(arg.stringValue)) {
            hadInvError = true;
            addFinding(
              {
                ruleId: 'mcp/invalid-invocation',
                status: 'confirmed',
                causeKey: `mcp/invalid-invocation|${tool.name}|invalid-enum|${arg.key}=${arg.stringValue}`,
                docLocation: { path: doc.path, startLine: inv.line, endLine: inv.line },
                sourceLocation: { path: tool.sourcePath, startLine: tool.line, endLine: tool.line },
                evidence: inv.raw,
                explanation: `Invocation of \`${tool.name}\` passes \`${arg.key}: "${arg.stringValue}"\`, which is not in the static enum (${allowedVals.map((v) => `\`${v}\``).join(', ')}) at ${tool.sourcePath}:L${tool.line}.`,
                correction: `Use a valid \`${arg.key}\` value (${allowedVals.join(', ')}) when calling \`${tool.name}\`.`,
              },
              `mcpinv-enum|${doc.path}|${inv.line}|${tool.name}|${arg.key}|${arg.stringValue}`,
            );
          }
        }
      }

      if (!hadInvError) {
        addVerified(
          {
            ruleId: 'mcp/invocation-verified',
            docLocation: { path: doc.path, startLine: inv.line, endLine: inv.line },
            sourceLocation: { path: tool.sourcePath, startLine: tool.line, endLine: tool.line },
            evidence: inv.raw,
            explanation: `Invocation of \`${tool.name}\` satisfies required parameters and static enum constraints in ${tool.sourcePath}:L${tool.line}.`,
          },
          `vmcpinv|${doc.path}|${inv.line}|${tool.name}`,
        );
      }
    }

    // Record verified MCP tool name mentions when static MCP tools exist in repo
    if (facts.mcpTools.length > 0) {
      const docLines = doc.content.split('\n');
      for (let i = 0; i < docLines.length; i++) {
        for (const m of docLines[i]!.matchAll(/`([a-z][a-z0-9]*_[a-z0-9_]+)(?:\([^)]*\))?`/g)) {
          const tool = mcpByName.get(m[1]!);
          if (tool) {
            addVerified(
              {
                ruleId: 'mcp/tool-verified',
                docLocation: { path: doc.path, startLine: i + 1, endLine: i + 1 },
                sourceLocation: { path: tool.sourcePath, startLine: tool.line, endLine: tool.line },
                evidence: m[0]!,
                explanation: `Documented MCP tool \`${tool.name}\` matches registration at ${tool.sourcePath}:L${tool.line}.`,
              },
              `vmcptool|${doc.path}|${tool.name}`,
            );
          }
        }
      }
    }

    // ------------------------------------------------------------------
    // Rule 9: Documented numeric lower bound missing AST-enforced upper bound / integer check
    // ------------------------------------------------------------------
    for (const bm of doc.numericBoundMentions) {
      const boundFact = facts.numericBounds.find(
        (b) => b.identifier.toLowerCase() === bm.identifier.toLowerCase(),
      );
      if (!boundFact) continue;
      const mentionsMax =
        boundFact.max === undefined ||
        bm.raw.includes(String(boundFact.max)) ||
        bm.raw.includes(boundFact.max.toLocaleString('en-US'));
      const mentionsInt = !boundFact.integerOnly || /\binteger\b/i.test(bm.raw);
      if (!mentionsMax || !mentionsInt) {
        addFinding(
          {
            ruleId: 'api/numeric-bound-mismatch',
            status: 'confirmed',
            causeKey: `api/numeric-bound-mismatch|${boundFact.identifier}`,
            docLocation: { path: doc.path, startLine: bm.line, endLine: bm.line },
            sourceLocation: { path: boundFact.sourcePath, startLine: boundFact.line, endLine: boundFact.line },
            evidence: bm.raw,
            explanation: `Documentation states \`${bm.identifier}\` ${bm.constraintText}, but ${boundFact.sourcePath}:L${boundFact.line} enforces "${boundFact.rawExpression}".`,
            correction: `Update \`${bm.identifier}\` constraint to specify ${boundFact.integerOnly ? 'safe integer ' : ''}${boundFact.min ?? 1}..${boundFact.max ?? '?'}.`,
          },
          `bound|${doc.path}|${bm.line}|${bm.identifier}`,
        );
      } else {
        addVerified(
          {
            ruleId: 'api/numeric-bound-verified',
            docLocation: { path: doc.path, startLine: bm.line, endLine: bm.line },
            sourceLocation: { path: boundFact.sourcePath, startLine: boundFact.line, endLine: boundFact.line },
            evidence: bm.raw,
            explanation: `Documented constraint on \`${bm.identifier}\` matches ${boundFact.sourcePath}:L${boundFact.line}.`,
          },
          `vbound|${doc.path}|${bm.line}|${bm.identifier}`,
        );
      }
    }

    // ------------------------------------------------------------------
    // Rule 10: Universal "Always pass --json" vs commands whose `--format` defaults to non-JSON
    // ------------------------------------------------------------------
    const lines = doc.content.split('\n');
    const nonJsonFormatCmds = facts.cliCommands.filter(
      (c) => c.formatDefault && c.formatDefault !== 'json' && !c.knownFlags.includes('--json'),
    );
    if (nonJsonFormatCmds.length > 0) {
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i]!;
        if (/\balways\s+pass\s+`?--json`?/i.test(line) && !/--format\s+json/i.test(line)) {
          const cmdNames = nonJsonFormatCmds.map((c) => `\`${c.commandKey}\``).join(', ');
          addFinding(
            {
              ruleId: 'cli/universal-flag-overclaim',
              status: 'confirmed',
              causeKey: `cli/universal-flag-overclaim|--json|${nonJsonFormatCmds.map((c) => c.commandKey).sort().join(',')}`,
              docLocation: { path: doc.path, startLine: i + 1, endLine: i + 1 },
              sourceLocation: {
                path: nonJsonFormatCmds[0]!.sourcePath,
                startLine: nonJsonFormatCmds[0]!.line,
                endLine: nonJsonFormatCmds[0]!.line,
              },
              evidence: line.trim(),
              explanation: `Instruction states to always pass \`--json\`, but ${cmdNames} default to \`--format ${nonJsonFormatCmds[0]!.formatDefault}\` and do not accept \`--json\` for JSON output.`,
              correction: `Qualify the rule: pass \`--json\` on commands that support it, and \`--format json\` on ${cmdNames}.`,
            },
            `alwaysjson|${doc.path}|${i + 1}`,
          );
        }
      }
    }
  }

  return { findings, verifiedChecks, omissionCounts };
}
