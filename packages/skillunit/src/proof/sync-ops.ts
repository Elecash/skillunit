/**
 * Operation handlers for `#heading` target sync operations:
 * `code-block`, `region`, `match`, `table`, `table-column`, and `list`.
 */
import { locateCodeBlocks, locateLists, locateTables, type MarkdownSection } from '../markdown.js';
import type { Origin, Problem } from '../problems.js';
import type { SectionSyncOp } from '../unit/contract.js';
import type { RangeReplacement, SpanEdit } from './planner.js';
import type { Regions } from './regions.js';
import { planTableColumnSync, planTableSync } from './sync-table.js';

export interface SectionSyncPlanInput {
  file: string;
  unitId: string;
  testFileLabel: string;
  origin: Origin;
  section: MarkdownSection;
  ops: readonly SectionSyncOp[];
  lines: readonly string[];
  regions: Regions;
  problems: Problem[];
  differences: Problem[];
  replacements: RangeReplacement[];
  spanEditsByLine: Map<number, SpanEdit[]>;
  claimRange(start: number, end: number): void;
  claimSpan(lineIdx: number, start: number, end: number): void;
}

/** Plans all structured sync ops for one `#heading` target unit without mutating `lines`. */
export function planSectionSyncOps(input: SectionSyncPlanInput): void {
  const { file, unitId, testFileLabel, origin, section, ops, lines, regions, problems, differences, replacements, spanEditsByLine } = input;
  const sectionCodeBlocks = locateCodeBlocks(section, lines);
  const sectionTables = locateTables(section, lines);
  const sectionLists = locateLists(section, lines);

  for (const op of ops) {
    switch (op.kind) {
      case 'code-block': {
        const matching = sectionCodeBlocks.filter((b) => b.lang === op.lang);
        const block = matching[op.index];
        if (!block) {
          const label = op.lang || 'untagged';
          problems.push({
            file,
            line: section.headingLine + 1,
            unit: unitId,
            severity: 'error',
            origin,
            message: `code block #${op.index} (${label}) not found under #${section.slug} (found ${matching.length})`,
          });
          break;
        }
        input.claimRange(block.openLine, block.closeLine + 1);
        if (block.code !== op.code) {
          const eol = lines[block.openLine]!.endsWith('\r\n') ? '\r\n' : '\n';
          const oldBodyLines = block.code === '' ? [] : block.code.split('\n');
          const newBodyLines = op.code === '' ? [] : op.code.split('\n');
          let i = 0;
          while (i < oldBodyLines.length && i < newBodyLines.length && oldBodyLines[i] === newBodyLines[i]) i++;
          differences.push({
            file,
            line: block.openLine + 2 + i,
            unit: unitId,
            severity: 'error',
            origin,
            message: `code block #${op.index} (${op.lang || 'plain'}) in #${section.slug} differs from its test. Run \`skillunit check --write\` to update it.`,
            lines: { build: newBodyLines[i] ?? null, skill: oldBodyLines[i] ?? null },
          });
          replacements.push({ id: unitId, origin, start: block.openLine + 1, end: block.closeLine, text: newBodyLines.map((l) => l + eol).join('') });
        }
        break;
      }

      case 'region': {
        const region = regions.regions.get(op.region);
        if (!region) {
          problems.push({
            file,
            line: section.headingLine + 1,
            unit: unitId,
            severity: 'error',
            origin,
            message: `region \`skill:${op.region}\` not found in ${testFileLabel} — wrap the example in \`#region skill:${op.region}\` ... \`#endregion\``,
          });
          break;
        }
        const matching = op.lang !== undefined ? sectionCodeBlocks.filter((b) => b.lang === op.lang) : sectionCodeBlocks;
        const block = matching[op.index];
        if (!block) {
          const label = op.lang !== undefined ? (op.lang || 'untagged') : 'any language';
          problems.push({
            file,
            line: section.headingLine + 1,
            unit: unitId,
            severity: 'error',
            origin,
            message: `code block #${op.index} (${label}) not found under #${section.slug} (found ${matching.length})`,
          });
          break;
        }
        input.claimRange(block.openLine, block.closeLine + 1);
        if (block.code !== region.code) {
          const eol = lines[block.openLine]!.endsWith('\r\n') ? '\r\n' : '\n';
          const oldBodyLines = block.code === '' ? [] : block.code.split('\n');
          const newBodyLines = region.code === '' ? [] : region.code.split('\n');
          let i = 0;
          while (i < oldBodyLines.length && i < newBodyLines.length && oldBodyLines[i] === newBodyLines[i]) i++;
          differences.push({
            file,
            line: block.openLine + 2 + i,
            unit: unitId,
            severity: 'error',
            origin,
            message: `code block #${op.index} (${block.lang || 'plain'}) in #${section.slug} differs from region \`skill:${op.region}\`. Run \`skillunit check --write\` to update it.`,
            lines: { build: newBodyLines[i] ?? null, skill: oldBodyLines[i] ?? null },
          });
          replacements.push({ id: unitId, origin, start: block.openLine + 1, end: block.closeLine, text: newBodyLines.map((l) => l + eol).join('') });
        }
        break;
      }

      case 'match': {
        let re: RegExp;
        try {
          re = new RegExp(op.pattern, (op.flags ?? '') + 'g');
        } catch (e) {
          problems.push({
            file,
            line: section.headingLine + 1,
            unit: unitId,
            severity: 'error',
            origin,
            message: `invalid syncMatch pattern /${op.pattern}/${op.flags ?? ''}: ${(e as Error).message}`,
          });
          break;
        }
        const found: Array<{ line: number; start: number; end: number; matched: string }> = [];
        let emptyMatch = false;
        for (let lineIdx = section.start; lineIdx < section.end; lineIdx++) {
          const rawLine = lines[lineIdx]!.replace(/\r?\n$/, '');
          re.lastIndex = 0;
          let m: RegExpExecArray | null;
          while ((m = re.exec(rawLine)) !== null) {
            if (m[0].length === 0) {
              emptyMatch = true;
              break;
            }
            found.push({ line: lineIdx, start: m.index, end: m.index + m[0].length, matched: m[0] });
          }
          if (emptyMatch) break;
        }
        const label = `/${op.pattern}/${op.flags ?? ''}`;
        if (emptyMatch) {
          problems.push({
            file,
            line: section.headingLine + 1,
            unit: unitId,
            severity: 'error',
            origin,
            message: `syncMatch pattern ${label} matched an empty string under #${section.slug}`,
          });
          break;
        }
        if (!found.length) {
          problems.push({
            file,
            line: section.headingLine + 1,
            unit: unitId,
            severity: 'error',
            origin,
            message: `syncMatch pattern ${label} matched nothing under #${section.slug}`,
          });
          break;
        }
        if (found.length > 1 && !op.all) {
          problems.push({
            file,
            line: found[0]!.line + 1,
            unit: unitId,
            severity: 'error',
            origin,
            message: `syncMatch pattern ${label} matched ${found.length} times under #${section.slug}; narrow the pattern, target a subheading, or pass \`{ all: true }\``,
          });
          break;
        }

        // Verify the pattern still matches its replacement on rerun so `--write` stays idempotent.
        let nonIdempotent = false;
        for (const hit of found) {
          input.claimSpan(hit.line, hit.start, hit.end);
          if (hit.matched !== op.replacement) {
            const rawLine = lines[hit.line]!.replace(/\r?\n$/, '');
            const previewLine = rawLine.slice(0, hit.start) + op.replacement + rawLine.slice(hit.end);
            const checkRe = new RegExp(op.pattern, (op.flags ?? '') + 'g');
            let rematch: RegExpExecArray | null;
            let matchedReplacement = false;
            while ((rematch = checkRe.exec(previewLine)) !== null) {
              if (rematch[0] === op.replacement) {
                matchedReplacement = true;
                break;
              }
              if (rematch[0].length === 0) break;
            }
            if (!matchedReplacement) {
              problems.push({
                file,
                line: hit.line + 1,
                unit: unitId,
                severity: 'error',
                origin,
                message: `syncMatch pattern ${label} would not match its own replacement ${JSON.stringify(op.replacement)} on rerun under #${section.slug}; widen the pattern (for example using \\d+) so reruns stay idempotent`,
              });
              nonIdempotent = true;
              break;
            }
          }
        }
        if (nonIdempotent) break;

        for (const hit of found) {
          if (hit.matched !== op.replacement) {
            differences.push({
              file,
              line: hit.line + 1,
              unit: unitId,
              severity: 'error',
              origin,
              message: `text matching ${label} in #${section.slug} differs from its test. Run \`skillunit check --write\` to update it.`,
              lines: { build: op.replacement, skill: hit.matched },
            });
            const list = spanEditsByLine.get(hit.line) ?? [];
            list.push({ id: unitId, origin, start: hit.start, end: hit.end, replacement: op.replacement });
            spanEditsByLine.set(hit.line, list);
          }
        }
        break;
      }

      case 'table':
        planTableSync(op, {
          file,
          unitId,
          origin,
          section,
          lines,
          tables: sectionTables,
          problems,
          differences,
          replacements,
          spanEditsByLine,
          claimRange: input.claimRange,
          claimSpan: input.claimSpan,
        });
        break;

      case 'table-column':
        planTableColumnSync(op, {
          file,
          unitId,
          origin,
          section,
          lines,
          tables: sectionTables,
          problems,
          differences,
          replacements,
          spanEditsByLine,
          claimRange: input.claimRange,
          claimSpan: input.claimSpan,
        });
        break;

      case 'list': {
        const list = sectionLists[op.index];
        if (!list) {
          problems.push({
            file,
            line: section.headingLine + 1,
            unit: unitId,
            severity: 'error',
            origin,
            message: `list #${op.index} not found under #${section.slug} (found ${sectionLists.length})`,
          });
          break;
        }
        input.claimRange(list.startLine, list.endLine);
        const actualItems = list.items.map((item) => item.text);
        const same = actualItems.length === op.items.length && actualItems.every((v, i) => v === op.items[i]);
        if (!same) {
          const eol = lines[list.startLine]!.endsWith('\r\n') ? '\r\n' : '\n';
          const renderedLines = op.items.map((item, i) =>
            list.ordered ? `${list.indent}${list.startNumber + i}${list.delimiter} ${item}${eol}` : `${list.indent}${list.delimiter} ${item}${eol}`,
          );
          let i = 0;
          while (i < actualItems.length && i < op.items.length && actualItems[i] === op.items[i]) i++;
          differences.push({
            file,
            line: (list.items[i]?.startLine ?? list.endLine - 1) + 1,
            unit: unitId,
            severity: 'error',
            origin,
            message: `list #${op.index} in #${section.slug} differs from its test. Run \`skillunit check --write\` to update it.`,
            lines: { build: op.items[i] ?? null, skill: actualItems[i] ?? null },
          });
          replacements.push({ id: unitId, origin, start: list.startLine, end: list.endLine, text: renderedLines.join('') });
        }
        break;
      }
    }
  }
}
