/**
 * JUnit XML reporter for CI systems: one `check` testsuite with one testcase per unit and per
 * file/config-level finding.
 */
import { join } from 'node:path';
import type { Problem } from '../problems.js';
import { buildChange, shown, withOrigin } from './text.js';
import type { CheckReport, ReportOptions } from './types.js';

interface Case {
  name: string;
  classname: string;
  failure?: string;
  error?: string;
  out?: string;
  properties?: Record<string, string>;
}

interface Suite {
  name: string;
  cases: Case[];
}

export function junit(report: CheckReport, options: ReportOptions): string {
  const suites: Suite[] = [];
  const line = (skill: string, p: Problem) => `${shown(join(skill, p.file), options)}:${p.line}  ${p.unit ?? '-'}  ${withOrigin(skill, p, options)}`;

  if (report.proof) {
    const { proof } = report;
    const base = proof.skill || options.cwd;
    const cases: Case[] = proof.units.map((u) => {
      const from = `${shown(join(base, u.test.file), options)}:${u.test.line}`;
      const c: Case = { name: u.id, classname: `check.${shown(join(base, u.file), options)}`, properties: { from: u.from, state: u.state, origin: from } };
      const mine = proof.problems.filter((p) => p.unit === u.id);
      const errors = mine.filter((p) => p.severity === 'error');
      const warnings = mine.filter((p) => p.severity === 'warning');
      if (errors.length) c.failure = errors.map((p) => line(base, p)).join('\n');
      if (warnings.length) c.out = warnings.map((p) => `warning: ${line(base, p)}`).join('\n');
      return c;
    });
    for (const p of proof.problems.filter((p) => !p.unit)) {
      const c: Case = { name: `${shown(join(base, p.file), options)}:${p.line}`, classname: 'check' };
      if (p.severity === 'error') c.failure = line(base, p);
      else c.out = `warning: ${line(base, p)}`;
      cases.push(c);
    }
    const change = buildChange(proof, options);
    if (change) cases.push({ name: shown(base, options), classname: 'check', out: change });
    suites.push({ name: 'check', cases });
  }

  const count = (cases: Case[], key: 'failure' | 'error') => cases.filter((c) => c[key] !== undefined).length;
  const all = suites.flatMap((s) => s.cases);
  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<testsuites name="SkillUnit" tests="${all.length}" failures="${count(all, 'failure')}" errors="${count(all, 'error')}">`,
  ];
  for (const suite of suites) {
    xml.push(
      `  <testsuite name="${esc(suite.name)}" tests="${suite.cases.length}" failures="${count(suite.cases, 'failure')}" errors="${count(suite.cases, 'error')}">`,
    );
    for (const c of suite.cases) {
      const body: string[] = [];
      if (c.properties) {
        body.push('      <properties>');
        for (const [k, v] of Object.entries(c.properties)) body.push(`        <property name="${esc(k)}" value="${esc(v)}"/>`);
        body.push('      </properties>');
      }
      if (c.failure !== undefined) body.push(`      <failure message="${esc(c.failure.split('\n')[0]!)}">${esc(c.failure)}</failure>`);
      if (c.error !== undefined) body.push(`      <error message="${esc(c.error.split('\n')[0]!)}">${esc(c.error)}</error>`);
      if (c.out !== undefined) body.push(`      <system-out>${esc(c.out)}</system-out>`);
      const open = `    <testcase name="${esc(c.name)}" classname="${esc(c.classname)}"`;
      xml.push(...(body.length ? [`${open}>`, ...body, '    </testcase>'] : [`${open}/>`]));
    }
    xml.push('  </testsuite>');
  }
  xml.push('</testsuites>', '');
  return xml.join('\n');
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}
