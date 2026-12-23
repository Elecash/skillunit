import ts from 'typescript';
import { extractBodyOps, type StaticOp } from './operations.js';
import { getObjectProp, literalString } from './ts-literals.js';

export const TARGET_HEADING = /^[a-z0-9]+(?:-[a-z0-9]+)*(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)*$/;
const SKILLUNIT_RUNNER_ENTRY = /^skillunit\/(?:vitest|node-test|jest|mocha|jasmine|bun|playwright|cypress)$/;

function leavesFolder(p: string): boolean {
  const norm = p.replace(/\\/g, '/');
  if (norm.startsWith('/') || /^[A-Za-z]:/.test(norm)) return true;
  let depth = 0;
  for (const part of norm.split('/')) {
    if (part === '..') depth--;
    else if (part !== '.' && part !== '') depth++;
    if (depth < 0) return true;
  }
  return false;
}

interface UnitTarget {
  file: string;
  heading: string;
  unitId: string | null;
  line: number;
  ops: StaticOp[];
}

function readTarget(node: ts.CallExpression, source: ts.SourceFile): UnitTarget | null {
  const [id, spec, body] = node.arguments;
  if (!spec || !ts.isObjectLiteralExpression(spec)) return null;
  const target = literalString(getObjectProp(spec, 'target'));
  if (!target || /[\0\r\n]/.test(target)) return null;
  const hash = target.indexOf('#');
  if (hash <= 0) return null;
  const file = target.slice(0, hash);
  const heading = target.slice(hash + 1).toLowerCase();
  if (!/\.md$/i.test(file) || leavesFolder(file) || !TARGET_HEADING.test(heading)) return null;

  let ops: StaticOp[] = [];
  if (body && (ts.isArrowFunction(body) || ts.isFunctionExpression(body))) ops = extractBodyOps(body);
  else if (!body && ['value', 'do', 'decide'].some((key) => getObjectProp(spec, key))) ops = [{ kind: 'section-write' }];

  const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
  return { file, heading, unitId: literalString(id), line, ops };
}

/** Follow named and namespace imports without loading or running the test file. */
export function unitTargets(path: string, content: string): UnitTarget[] {
  if (!content.includes('skillunit/') || !content.includes('target')) return [];
  const source = ts.createSourceFile(path, content, ts.ScriptTarget.Latest, true);
  const names = new Set<string>();
  const namespaces = new Set<string>();
  for (const stmt of source.statements) {
    if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier)) continue;
    if (!SKILLUNIT_RUNNER_ENTRY.test(stmt.moduleSpecifier.text)) continue;
    const bindings = stmt.importClause?.namedBindings;
    if (!bindings) continue;
    if (ts.isNamespaceImport(bindings)) {
      namespaces.add(bindings.name.text);
      continue;
    }
    for (const el of bindings.elements) {
      if ((el.propertyName ?? el.name).text === 'unit') names.add(el.name.text);
    }
  }
  if (!names.size && !namespaces.size) return [];

  const targets: UnitTarget[] = [];
  function isUnit(callee: ts.Expression) {
    if (ts.isIdentifier(callee)) return names.has(callee.text);
    return (
      ts.isPropertyAccessExpression(callee) &&
      ts.isIdentifier(callee.expression) &&
      namespaces.has(callee.expression.text) &&
      callee.name.text === 'unit'
    );
  }
  function visit(node: ts.Node) {
    if (ts.isCallExpression(node) && isUnit(node.expression)) {
      const target = readTarget(node, source);
      if (target) targets.push(target);
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return targets;
}
