#!/usr/bin/env node
/**
 * Reproduces all aggregate tables and task-level 95% bootstrap confidence intervals
 * from `benchmarks/claude-5.5/runs.json`.
 *
 * Repeated runs of the same task (3 runs x 2 models = 6 runs per task per condition)
 * are clustered by unique task so repeated runs are never treated as independent samples.
 *
 * Usage: node benchmarks/claude-5.5/compute-stats.mjs
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataset = JSON.parse(readFileSync(join(__dirname, 'runs.json'), 'utf8'));

const CONDS = ['no-skill', 'prose', 'target', 'skillunit'];
const MODELS = ['claude-opus-5-5', 'claude-sonnet-5-5'];
const BOOT_ITERS = 20_000;

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function bootstrapCI(values, seed = 42, iters = BOOT_ITERS) {
  const rand = mulberry32(seed);
  const n = values.length;
  const means = new Float64Array(iters);
  for (let i = 0; i < iters; i++) {
    let sum = 0;
    for (let j = 0; j < n; j++) sum += values[Math.floor(rand() * n)];
    means[i] = sum / n;
  }
  means.sort();
  return [means[Math.floor(0.025 * iters)], means[Math.floor(0.975 * iters)]];
}

const primary = dataset.runs.filter((r) => r.includedInAggregate);
const byCondTask = Object.fromEntries(CONDS.map((c) => [c, new Map()]));
const taskCategory = new Map();

for (const r of primary) {
  const tid = `${r.repo}::${r.taskId}`;
  taskCategory.set(tid, r.category);
  const map = byCondTask[r.condition];
  if (!map.has(tid)) map.set(tid, []);
  map.get(tid).push(r.passed ? 1 : 0);
}

const allTasks = [...taskCategory.keys()].sort();
const coreTasks = allTasks.filter((t) => taskCategory.get(t) === 'core');
const driftTasks = allTasks.filter((t) => taskCategory.get(t) === 'drift-check');

const pct = (v) => `${(v * 100).toFixed(1)}%`;
const pp = (v) => `${v >= 0 ? '+' : ''}${(v * 100).toFixed(1)} pp`;

console.log(`Dataset: ${dataset.meta.title}`);
console.log(`Primary aggregate: ${dataset.meta.primaryRepos} repos, ${allTasks.length} unique tasks (${coreTasks.length} core, ${driftTasks.length} drift-check), ${primary.length} runs.`);
console.log(`Bootstrap: ${BOOT_ITERS} task-level cluster resamples (seed=42).\n`);

for (const [label, tids] of [
  ['Overall', allTasks],
  ['Core', coreTasks],
  ['Drift-check', driftTasks],
]) {
  console.log(`=== ${label} (n=${tids.length} tasks, ${tids.length * 6} runs/condition) ===`);
  for (const c of CONDS) {
    const taskMeans = tids.map((t) => {
      const vals = byCondTask[c].get(t);
      return vals.reduce((a, b) => a + b, 0) / vals.length;
    });
    const passed = tids.reduce((acc, t) => acc + byCondTask[c].get(t).reduce((a, b) => a + b, 0), 0);
    const total = tids.reduce((acc, t) => acc + byCondTask[c].get(t).length, 0);
    const mean = passed / total;
    const [lo, hi] = bootstrapCI(taskMeans);
    console.log(`  ${c.padEnd(10)} ${String(passed).padStart(3)}/${total} (${pct(mean).padStart(5)})  95% task CI: [${pct(lo)}, ${pct(hi)}]`);
  }
  for (const [a, b] of [
    ['prose', 'no-skill'],
    ['target', 'prose'],
    ['skillunit', 'prose'],
    ['target', 'skillunit'],
  ]) {
    const diffs = tids.map((t) => {
      const va = byCondTask[a].get(t);
      const vb = byCondTask[b].get(t);
      return va.reduce((x, y) => x + y, 0) / va.length - vb.reduce((x, y) => x + y, 0) / vb.length;
    });
    const mean = diffs.reduce((x, y) => x + y, 0) / diffs.length;
    const [lo, hi] = bootstrapCI(diffs);
    console.log(`    paired (${a} - ${b}): ${pp(mean).padStart(8)}  95% CI: [${pp(lo)}, ${pp(hi)}]`);
  }
  console.log('');
}

// Per-model check
for (const m of MODELS) {
  const rows = primary.filter((r) => r.model === m);
  const summary = CONDS.map((c) => {
    const cr = rows.filter((r) => r.condition === c);
    const p = cr.filter((r) => r.passed).length;
    return `${c}=${p}/${cr.length}`;
  }).join('  ');
  console.log(`${m}: ${summary}`);
}
