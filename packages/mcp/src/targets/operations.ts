import ts from 'typescript';
import { MAX_REGEX_LENGTH, parseSyncMatchRegex, type SyncMatchMatcher } from './sync-match.js';
import { getObjectProp, literalNonNegInt, literalString } from './ts-literals.js';

export type StaticOp =
  | { kind: 'sync-match'; matcher: SyncMatchMatcher; all: boolean }
  | { kind: 'sync-code'; lang: string; index: number }
  | { kind: 'sync-region'; lang?: string; index: number }
  | { kind: 'sync-table'; index: number }
  | { kind: 'sync-list'; index: number }
  | { kind: 'section-table'; column: string | number }
  | { kind: 'section-code'; lang?: string }
  | { kind: 'section-list' }
  | { kind: 'section-read' }
  | { kind: 'section-write' };

// Keep the declaration even if its arguments are too dynamic to identify a passage.
const sectionRead: StaticOp = { kind: 'section-read' };
const literalIndex = (arg?: ts.Expression) => (arg === undefined ? 0 : literalNonNegInt(arg));

function syncOperation(method: string, args: readonly ts.Expression[]): StaticOp | undefined {
  const [first, second, third] = args;
  switch (method) {
    case 'syncMatch': {
      const all = !!third && ts.isObjectLiteralExpression(third) && getObjectProp(third, 'all')?.kind === ts.SyntaxKind.TrueKeyword;
      if (first && ts.isRegularExpressionLiteral(first)) {
        const matcher = parseSyncMatchRegex(first.text);
        return matcher ? { kind: 'sync-match', matcher, all } : sectionRead;
      }
      const text = literalString(first);
      if (!text || /[\r\n]/.test(text) || text.length > MAX_REGEX_LENGTH) return sectionRead;
      return { kind: 'sync-match', matcher: { kind: 'literal', text, ignoreCase: false }, all };
    }
    case 'syncCodeBlock': {
      const lang = literalString(first);
      const index = literalIndex(third);
      if (lang === null || index === null) return sectionRead;
      return { kind: 'sync-code', lang: lang.toLowerCase(), index };
    }
    case 'syncRegion': {
      if (!first || !ts.isObjectLiteralExpression(first)) {
        const index = literalIndex(first);
        return index === null ? sectionRead : { kind: 'sync-region', index };
      }
      const index = literalIndex(getObjectProp(first, 'index'));
      const langArg = getObjectProp(first, 'lang');
      if (index === null) return sectionRead;
      if (!langArg) return { kind: 'sync-region', index };
      const lang = literalString(langArg);
      return lang === null ? sectionRead : { kind: 'sync-region', index, lang: lang.toLowerCase() };
    }
    case 'syncTable': {
      if (!first || !ts.isObjectLiteralExpression(first)) return sectionRead;
      const index = literalIndex(getObjectProp(first, 'index'));
      return index === null ? sectionRead : { kind: 'sync-table', index };
    }
    case 'syncList': {
      const index = literalIndex(second);
      return index === null ? sectionRead : { kind: 'sync-list', index };
    }
    case 'value':
    case 'markdown':
    case 'table':
    case 'list':
    case 'example':
      return { kind: 'section-write' };
  }
}

function sectionOperation(method: string, arg?: ts.Expression): StaticOp | undefined {
  switch (method) {
    case 'table': {
      const column = arg ? (literalString(arg) ?? literalNonNegInt(arg)) : 0;
      return column === null ? sectionRead : { kind: 'section-table', column };
    }
    case 'codeBlocks': {
      if (!arg) return { kind: 'section-code' };
      const lang = literalString(arg);
      return lang === null ? sectionRead : { kind: 'section-code', lang: lang.toLowerCase() };
    }
    case 'listItems':
      return { kind: 'section-list' };
    case 'codes':
    case 'urls':
      return sectionRead;
  }
}

export function extractBodyOps(body: ts.ArrowFunction | ts.FunctionExpression): StaticOp[] {
  const name = body.parameters[0]?.name;
  if (!name || !ts.isIdentifier(name)) return [];
  const isContext = (node: ts.Node) => ts.isIdentifier(node) && node.text === name.text;
  const isSection = (node: ts.Node) => ts.isPropertyAccessExpression(node) && isContext(node.expression) && node.name.text === 'section';
  const ops: StaticOp[] = [];

  function visit(node: ts.Node) {
    if (node !== body && ts.isFunctionLike(node) && node.parameters.some((p) => isContext(p.name))) return;
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const { expression, name } = node.expression;
      let op: StaticOp | undefined;
      if (isContext(expression)) op = syncOperation(name.text, node.arguments);
      else if (isSection(expression)) op = sectionOperation(name.text, node.arguments[0]);
      if (op) ops.push(op);
    } else if (ts.isPropertyAccessExpression(node) && isSection(node.expression) && node.name.text === 'text') {
      ops.push(sectionRead);
    }
    ts.forEachChild(node, visit);
  }

  visit(body);
  return ops;
}
