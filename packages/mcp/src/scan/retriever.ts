import type { ParsedMarkdownDocument } from './markdown-parser.js';
import type { CandidatePassageMatch, DiscoveredSourceFacts } from './types.js';

interface PassageWindow {
  path: string;
  startLine: number;
  endLine: number;
  text: string;
  lower: string;
}

function buildPassageWindows(docs: ParsedMarkdownDocument[]): PassageWindow[] {
  const windows: PassageWindow[] = [];
  for (const doc of docs) {
    const lines = doc.content.split('\n');
    let curStart = 1;
    let curLines: string[] = [];

    const flush = (endLine: number) => {
      const joined = curLines.join('\n').trim();
      if (joined.length > 0) {
        windows.push({
          path: doc.path,
          startLine: curStart,
          endLine,
          text: joined,
          lower: joined.toLowerCase(),
        });
      }
      curLines = [];
    };

    for (let i = 0; i < lines.length; i++) {
      const l = lines[i]!;
      if (/^#{1,4}\s/.test(l) && curLines.length > 0) {
        flush(i);
        curStart = i + 1;
      }
      curLines.push(l);
      if (curLines.length >= 25 && l.trim() === '') {
        flush(i + 1);
        curStart = i + 2;
      }
    }
    flush(lines.length);
  }
  return windows;
}

function findBestWindow(
  terms: string[],
  windows: PassageWindow[],
): { window: PassageWindow; score: number } | null {
  const cleanTerms = terms.map((t) => t.toLowerCase()).filter((t) => t.length >= 3);
  if (cleanTerms.length === 0) return null;

  let best: { window: PassageWindow; score: number } | null = null;
  for (const w of windows) {
    let hits = 0;
    for (const t of cleanTerms) {
      if (w.lower.includes(t)) hits++;
    }
    if (hits === 0) continue;
    const score = hits / cleanTerms.length;
    if (!best || score > best.score) {
      best = { window: w, score };
    }
  }
  return best;
}

/**
 * Code -> Doc candidate passage retrieval:
 * Given statically discovered source facts (CLI commands, function return shapes,
 * numeric bounds, MCP tools, package names), locates the best matching Markdown passage
 * in the discovered skill files. Output is measurable and reusable for Phase 1.5 targeted AI.
 */
export function retrieveCandidatePassages(
  docs: ParsedMarkdownDocument[],
  facts: DiscoveredSourceFacts,
): {
  totalSourceFacts: number;
  retrievedCount: number;
  missedCount: number;
  matches: CandidatePassageMatch[];
} {
  const windows = buildPassageWindows(docs);
  const matches: CandidatePassageMatch[] = [];

  for (const cmd of facts.cliCommands) {
    const terms = [cmd.commandKey, ...cmd.args.filter((a) => a.required).map((a) => `--${a.name}`)];
    const hit = findBestWindow([cmd.commandKey], windows) ?? findBestWindow(terms, windows);
    matches.push({
      factKind: 'cli_command',
      factKey: cmd.commandKey,
      sourceLocation: { path: cmd.sourcePath, startLine: cmd.line, endLine: cmd.line },
      matchedDocPath: hit?.window.path ?? null,
      matchedLines: hit ? [hit.window.startLine, hit.window.endLine] : null,
      matchedText: hit ? hit.window.text.slice(0, 400) : null,
      score: hit ? Number(hit.score.toFixed(3)) : 0,
    });
  }

  for (const fn of facts.functionReturns) {
    const hit = findBestWindow([fn.functionName], windows);
    matches.push({
      factKind: 'export',
      factKey: fn.functionName,
      sourceLocation: { path: fn.sourcePath, startLine: fn.line, endLine: fn.line },
      matchedDocPath: hit?.window.path ?? null,
      matchedLines: hit ? [hit.window.startLine, hit.window.endLine] : null,
      matchedText: hit ? hit.window.text.slice(0, 400) : null,
      score: hit ? Number(hit.score.toFixed(3)) : 0,
    });
  }

  for (const b of facts.numericBounds) {
    const hit = findBestWindow([b.identifier], windows);
    matches.push({
      factKind: 'constant_or_bound',
      factKey: b.identifier,
      sourceLocation: { path: b.sourcePath, startLine: b.line, endLine: b.line },
      matchedDocPath: hit?.window.path ?? null,
      matchedLines: hit ? [hit.window.startLine, hit.window.endLine] : null,
      matchedText: hit ? hit.window.text.slice(0, 400) : null,
      score: hit ? Number(hit.score.toFixed(3)) : 0,
    });
  }

  for (const pkg of facts.packages) {
    for (const binName of Object.keys(pkg.bins)) {
      const hit = findBestWindow([binName], windows) ?? findBestWindow([pkg.name], windows);
      matches.push({
        factKind: 'package_name',
        factKey: `${pkg.name} (bin: ${binName})`,
        sourceLocation: { path: pkg.manifestPath, startLine: 1, endLine: 10 },
        matchedDocPath: hit?.window.path ?? null,
        matchedLines: hit ? [hit.window.startLine, hit.window.endLine] : null,
        matchedText: hit ? hit.window.text.slice(0, 400) : null,
        score: hit ? Number(hit.score.toFixed(3)) : 0,
      });
    }
  }

  const retrievedCount = matches.filter((m) => m.matchedDocPath !== null).length;
  return {
    totalSourceFacts: matches.length,
    retrievedCount,
    missedCount: matches.length - retrievedCount,
    matches,
  };
}
