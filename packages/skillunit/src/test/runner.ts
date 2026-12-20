/**
 * Asks the decision model the questions the tests declared, about the skill folder as it is, and
 * builds the report. One request per file of the skill and set of `with` files, with every
 * question about them. The text output and `--json` both print this same report, so people and
 * CI read the same data.
 */
import type { Config, Thresholds } from '../config.js';
import type { DecisionModel, DecisionRequest } from '../models/index.js';
import type { RunReport } from '../proof/layer.js';
import { buildBaselineRequest, buildRequest, estimateTokens, read, type TokenEstimate, type Verdict } from './reader.js';
import { NONE } from '../unit/contract.js';
import type { Collected, Question, QuestionProblem, TestCase } from './questions.js';
import { readSkillText, readWithFiles } from './skill-text.js';

type Usage = { input_tokens: number; output_tokens: number };

/** One request: the questions about one file of the skill, read with the same `with` files. */
export interface RequestReport {
  /** For state requests file is a display label. The data itself stays out of the report. */
  state?: true;
  file: string;
  sections: string[];
  /** Other files the reader got too (from `with`), in the order they were sent. */
  with: string[];
  /** Length of the text the questions read: the part of `file` plus every `with` file. */
  chars: number;
  /** Estimated input tokens of the whole request, every question with the instructions: what a run would bill. */
  estimatedTokens: number;
  model?: string;
  verdicts: Verdict[];
  usage: Usage;
  /** Why the request could not run: a missing heading, a request too large, a failed call… */
  error?: string;
  /** The questions of the request that could not run, when it could not: where each is declared. */
  questions?: { id: string; unit?: string; declared: { file: string; line: number } }[];
}

export interface Report {
  ok: boolean;
  /** `--advisory`: a question that fails is reported and does not fail the run. */
  advisory?: true;
  /** `--baseline`: each skill question was also asked without the skill text. */
  baseline?: true;
  skill: string | false;
  /** The provider asked: the `id` of the decision model. */
  provider?: string;
  dryRun: boolean;
  /** What the verdicts were judged with. */
  thresholds: Thresholds;
  /** What ran the tests that declare the questions, when `test` ran them itself. */
  run?: RunReport;
  requests: RequestReport[];
  /** Questions that cannot be asked, and what kept the questions from being collected. */
  problems: QuestionProblem[];
  /** With `--changed`: the base the changed skill files were found against. */
  changed?: { ref: string; commit: string };
  summary: {
    tests: number;
    passed: number;
    /** Verdicts near their threshold, pass or fail. */
    borderline: number;
    /** Questions a selection (`--changed`) left out. */
    skipped: number;
    /** Questions left out because the test that declares them failed: they are in no request. */
    leftOut: number;
    /** With `--baseline`: aggregate ablation metrics across skill questions. */
    baseline?: {
      measured: number;
      passed: number;
      redundant: number;
      avgLift: number;
    };
    usage: Usage;
  };
}

/** Whether to ask a question (`--changed`). */
export type Selection = (question: Question) => boolean;

export interface RunOptions {
  /** Check that the questions can be asked, headings exist and requests fit the model's limits; send nothing. */
  dryRun?: boolean;
  select?: Selection;
  /** What ran the tests, when `test` ran them. */
  run?: RunReport;
  /** Problems found before the questions were asked, such as a run of the tests that failed. */
  problems?: QuestionProblem[];
  /** How many questions the failed tests declare: they cannot be asked. */
  leftOut?: number;
  /** A question that fails does not fail the run; one that cannot be asked still does. */
  advisory?: boolean;
  /** Also ask each skill question without the skill text to measure skill lift. */
  baseline?: boolean;
}

export async function runAll(config: Config, model: DecisionModel, collected: Collected, options: RunOptions = {}): Promise<Report> {
  const dryRun = options.dryRun ?? false;
  const baseline = options.baseline === true;
  const selected = options.select ? collected.questions.filter(options.select) : collected.questions;
  const skipped = collected.questions.length - selected.length;

  const requests: RequestReport[] = [];
  for (const group of groups(selected)) {
    for (const chunk of chunks(group.questions, model.limits.questionsPerRequest)) {
      requests.push(await runRequest({ ...group, questions: chunk }, config, model, dryRun, baseline));
    }
  }
  const problems = [...(options.problems ?? []), ...collected.problems];

  const summary: Report['summary'] = { tests: 0, passed: 0, borderline: 0, skipped, leftOut: options.leftOut ?? 0, usage: { input_tokens: 0, output_tokens: 0 } };
  let baseMeasured = 0;
  let basePassed = 0;
  let baseRedundant = 0;
  let liftSum = 0;
  for (const r of requests) {
    summary.tests += r.verdicts.length;
    summary.passed += r.verdicts.filter((v) => v.pass).length;
    summary.borderline += r.verdicts.filter((v) => v.borderline).length;
    summary.usage.input_tokens += r.usage.input_tokens;
    summary.usage.output_tokens += r.usage.output_tokens;
    for (const v of r.verdicts) {
      if (!v.baseline) continue;
      baseMeasured++;
      if (v.baseline.pass) basePassed++;
      if (v.baseline.redundant) baseRedundant++;
      liftSum += v.baseline.lift;
    }
  }
  if (baseline && !dryRun && baseMeasured > 0) {
    summary.baseline = {
      measured: baseMeasured,
      passed: basePassed,
      redundant: baseRedundant,
      avgLift: Number((liftSum / baseMeasured).toFixed(4)),
    };
  }
  // A verdict that fails fails the run unless it is advisory; what is not a verdict always does.
  const advisory = options.advisory === true;
  const ok = !problems.length && requests.every((r) => !r.error && (advisory || r.verdicts.every((v) => v.pass)));
  return {
    ok,
    ...(advisory ? { advisory: true as const } : {}),
    ...(baseline ? { baseline: true as const } : {}),
    skill: config.skill,
    provider: model.id,
    dryRun,
    thresholds: { ...config.thresholds },
    ...(options.run ? { run: options.run } : {}),
    requests,
    problems,
    summary,
  };
}

interface Group {
  snapshot?: { state: unknown };
  file: string;
  sections: string[];
  withFiles: string[] | 'all';
  questions: Question[];
}

/** JSON records have already normalized values. Preserve array order. */
function sortedKeys(_key: string, value: unknown): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
}

/** The questions by file, sections and `with` files, in the order the first of each was declared. */
function groups(questions: Question[]): Group[] {
  const out = new Map<string, Group>();
  for (const q of questions) {
    const snapshot = 'state' in q ? { state: q.state } : undefined;
    const key = snapshot ? JSON.stringify([q.file, snapshot.state], sortedKeys) : JSON.stringify([q.file, q.sections, q.withFiles]);
    const group = out.get(key) ?? { snapshot, file: q.file, sections: q.sections, withFiles: q.withFiles, questions: [] };
    group.questions.push(q);
    out.set(key, group);
  }
  return [...out.values()];
}

/** The questions in runs that fit `limit` questions, every phrasing counted. */
function chunks(questions: Question[], limit: number | undefined): Question[][] {
  if (limit === undefined) return [questions];
  const out: Question[][] = [];
  let current: Question[] = [];
  let count = 0;
  for (const q of questions) {
    if (current.length && count + q.scenarios.length > limit) {
      out.push(current);
      current = [];
      count = 0;
    }
    current.push(q);
    count += q.scenarios.length;
  }
  if (current.length) out.push(current);
  return out;
}

async function runRequest(group: Group, config: Config, model: DecisionModel, dryRun: boolean, baseline: boolean): Promise<RequestReport> {
  const report: RequestReport = {
    ...(group.snapshot ? { state: true as const } : {}),
    file: group.file,
    sections: group.sections,
    with: [],
    chars: 0,
    estimatedTokens: 0,
    verdicts: [],
    usage: { input_tokens: 0, output_tokens: 0 },
  };
  const tests: TestCase[] = group.questions;
  try {
    let text: string;
    let references: Record<string, string> = {};
    if (group.snapshot) {
      text = JSON.stringify(group.snapshot.state);
    } else {
      if (config.skill === false) throw new Error('skill is false, so no skill file can be read');
      text = readSkillText(config.skill, group.file, group.sections);
      references = readWithFiles(config.skill, group.file, group.withFiles);
    }
    report.with = Object.keys(references);
    report.chars = text.length + Object.values(references).reduce((n, r) => n + r.length, 0);

    const request = buildRequest(text, tests, config.context, references, group.snapshot);
    const estimate = estimateTokens(request);
    report.estimatedTokens = estimate.request;
    checkCounts(model, request);
    checkLimits(model, estimate, text, references, group.snapshot !== undefined);

    const baseRequest = baseline && !group.snapshot ? buildBaselineRequest(tests, config.context) : undefined;
    if (baseRequest) {
      const baseEstimate = estimateTokens(baseRequest);
      report.estimatedTokens += baseEstimate.request;
      checkCounts(model, baseRequest);
      checkLimits(model, baseEstimate, '', {}, false);
    }

    if (dryRun) {
      report.verdicts = tests.map((t) => ({
        id: t.id,
        expect: t.expect,
        answer: '(dry run)',
        confidence: 0,
        expectedProb: 0,
        pass: true,
        weak: false,
        borderline: false,
        scenario: t.scenarios[0]!,
        question: t.question,
        ...(t.unit ? { unit: t.unit } : {}),
        ...(t.declared ? { declared: t.declared } : {}),
      }));
      return report;
    }

    if (baseRequest) {
      const [result, baseResult] = await Promise.all([
        read(model, request, tests, config.thresholds),
        read(model, baseRequest, tests, config.thresholds),
      ]);
      report.verdicts = result.verdicts.map((v, i) => {
        const bv = baseResult.verdicts[i]!;
        const lift = Number((v.expectedProb - bv.expectedProb).toFixed(4));
        const redundant = v.expect !== NONE && v.pass && bv.pass;
        return {
          ...v,
          baseline: { answer: bv.answer, expectedProb: bv.expectedProb, pass: bv.pass, lift, redundant },
        };
      });
      report.model = result.model;
      report.usage = {
        input_tokens: result.usage.input_tokens + baseResult.usage.input_tokens,
        output_tokens: result.usage.output_tokens + baseResult.usage.output_tokens,
      };
      return report;
    }

    const result = await read(model, request, tests, config.thresholds);
    report.verdicts = result.verdicts;
    report.model = result.model;
    report.usage = result.usage;
    return report;
  } catch (e) {
    return {
      ...report,
      error: (e as Error).message,
      questions: group.questions.map((q) => ({ id: q.id, ...(q.unit ? { unit: q.unit } : {}), declared: q.declared })),
    };
  }
}

/** Refuses a request with more questions, or a question with more options, than the model takes. */
function checkCounts(model: DecisionModel, request: DecisionRequest) {
  const { questionsPerRequest, optionsPerQuestion } = model.limits;
  if (questionsPerRequest !== undefined && request.questions.length > questionsPerRequest) {
    throw new Error(
      `too many phrasings: the question ${request.questions[0]!.id.replace(/#\d+$/, '')} has ${request.questions.length}; ${model.id} takes ${questionsPerRequest} in one request`,
    );
  }
  if (optionsPerQuestion === undefined) return;
  const over = request.questions.find((q) => (q.options?.length ?? 0) > optionsPerQuestion);
  if (over) {
    throw new Error(
      `too many options: the question ${over.id.replace(/#\d+$/, '')} has ${over.options!.length}, \`none\` included; ${model.id} takes ${optionsPerQuestion} in one question`,
    );
  }
}

/** Refuses a request the model would reject, and says which files make it big. */
function checkLimits(model: DecisionModel, estimate: TokenEstimate, text: string, references: Record<string, string>, snapshot: boolean) {
  const fmt = (n: number) => n.toLocaleString('en-US');
  const { perQuestionTokens, perRequestTokens } = model.limits;
  const advice = snapshot ? '' : '. Give some of the questions about this file a `section`, so they are asked apart';
  const over =
    estimate.stateAndLongestQuestion > perQuestionTokens
      ? `${snapshot ? 'the state' : 'the skill text'} plus the longest question is about ${fmt(estimate.stateAndLongestQuestion)} tokens; ${model.id} takes ${fmt(perQuestionTokens)}`
      : estimate.request > perRequestTokens
        ? `the request is about ${fmt(estimate.request)} tokens; ${model.id} takes ${fmt(perRequestTokens)}${advice}`
        : '';
  if (!over) return;
  if (snapshot) throw new Error(`too large: ${over}. Select fewer fields in state.`);
  const sizes = [['the file under test', text.length] as const, ...Object.entries(references).map(([p, r]) => [p, r.length] as const)]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([p, n]) => `${p} ${fmt(n)} chars`)
    .join(', ');
  throw new Error(`too large: ${over}. Largest parts: ${sizes}. List fewer files in \`with\`.`);
}
