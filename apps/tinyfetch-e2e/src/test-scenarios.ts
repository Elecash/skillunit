import { afterAll, expect, it } from 'vitest';
import { App } from './app.js';
import type { Expected, Scenario } from './scenarios.js';

afterAll(() => App.removeAll());

function observe(report: Record<string, any>): Required<Expected> {
  return {
    proof: (report.proof?.problems ?? []).filter((p: any) => p.severity === 'error').map((p: any) => p.unit ?? p.file).sort(),
    proofWarnings: (report.proof?.problems ?? []).filter((p: any) => p.severity === 'warning').map((p: any) => p.unit ?? p.file).sort(),
  };
}

export function testScenarios(scenarios: Scenario[]) {
  for (const scenario of scenarios) {
    it(`${scenario.name}: ${scenario.change}`, async () => {
      const app = App.copy(scenario.name.replace(/\W+/g, '-'));
      await scenario.apply(app);
      const run = app.run('check');
      const seen = observe(run.report);
      const want = scenario.expect;

      expect({
        proof: seen.proof,
        proofWarnings: seen.proofWarnings,
      }).toEqual({
        proof: [...(want.proof ?? [])].sort(),
        proofWarnings: [...(want.proofWarnings ?? [])].sort(),
      });
      expect(run.code).toBe(!want.proof?.length ? 0 : 1);
    });
  }
}
