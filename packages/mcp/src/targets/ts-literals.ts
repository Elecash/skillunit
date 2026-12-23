// Read only literal syntax. Dynamic expressions never run during an audit.
import ts from 'typescript';

export function literalString(node: ts.Expression | undefined): string | null {
  if (!node) return null;
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  return null;
}

export function literalNonNegInt(node: ts.Expression | undefined): number | null {
  if (!node || !ts.isNumericLiteral(node)) return null;
  const n = Number(node.text);
  return Number.isInteger(n) && n >= 0 ? n : null;
}

function propKeyName(name: ts.PropertyName): string | null {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNoSubstitutionTemplateLiteral(name)) return name.text;
  return null;
}

export function getObjectProp(obj: ts.ObjectLiteralExpression, key: string): ts.Expression | undefined {
  for (const prop of obj.properties) {
    if (ts.isPropertyAssignment(prop) && propKeyName(prop.name) === key) return prop.initializer;
  }
  return undefined;
}
