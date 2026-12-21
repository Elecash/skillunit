import { describe, expect, it } from 'vitest';
import {
  cloudflare,
  CLOUDFLARE_DEFAULT_MODEL,
  cloudflareEndpoint,
  CLOUDFLARE_LIMITS,
  CLOUDFLARE_MODEL_ALIASES,
  errorMessage,
  fromCloudflare,
  limitsForCloudflareModel,
  resolveCloudflareModel,
  retryable,
  toCloudflare,
  type CloudflareResponse,
} from './cloudflare.js';
import { DEFAULT_THRESHOLDS } from '../config.js';
import { judge } from '../test/reader.js';
import type { DecisionRequest } from './types.js';

const NONE = { id: 'none', description: 'None of the options above: the skill says something different, or it does not settle this' };

/** Three questions of tinyfetch's retries spec, as SkillUnit builds them. */
const request: DecisionRequest = {
  instructions: 'The `skill` in the state is a document that an AI coding agent must follow.',
  state: { skill: '# tinyfetch — retries\n\nRetry only GET, HEAD, PUT and DELETE.' },
  questions: [
    {
      id: 'post-no-retry#1',
      text: 'Situation: An order is created with `tf.post`, and the network drops now and then.\nQuestion: Should the agent pass `retry` to that call?',
      options: [{ id: 'retry', description: 'Pass `retry`.' }, { id: 'no-retry', description: 'Leave `retry` out.' }, NONE],
    },
    { id: 'get-may-retry', text: 'Situation: A list of users is read with `tf.get`, and the API sometimes answers 503.\nQuestion: May the agent pass `retry` to that call?' },
    {
      id: 'retry-methods-bare.2',
      text: 'Situation: The agent adds `retry` to the calls of a client that uses every method tinyfetch has.\nQuestion: Which methods may get `retry`?',
      options: [{ id: 'get-head-put-delete' }, { id: 'all', description: 'Every method, POST and PATCH included.' }, NONE],
    },
  ],
};

/** Response in the shape of Cloudflare Workers AI `/ai/run/@cf/cloudflare/clef-2` for these three questions. */
const response: CloudflareResponse = {
  success: true,
  errors: [],
  result: {
    model: 'clef-2',
    answers: {
      q0: { type: 'choice', choice: 'no-retry', probabilities: { retry: 0.01, 'no-retry': 0.94, none: 0.05 }, confidence: 0.94 },
      q1: { type: 'noul', noul: 0.99 },
      q2: { type: 'choice', choice: 'get-head-put-delete', probabilities: { 'get-head-put-delete': 0.91, all: 0.02, none: 0.07 }, confidence: 0.91 },
    },
    usage: { input_tokens: 1820 },
  },
};

describe('model resolution and limits', () => {
  it('defaults to @cf/cloudflare/clef-2, resolves short aliases, and passes full ids through', () => {
    expect(resolveCloudflareModel()).toBe('@cf/cloudflare/clef-2');
    expect(resolveCloudflareModel('clef-2')).toBe('@cf/cloudflare/clef-2');
    expect(resolveCloudflareModel('clef')).toBe('@cf/cloudflare/clef');
    expect(resolveCloudflareModel('clef-flash')).toBe('@cf/cloudflare/clef-flash');
    expect(resolveCloudflareModel('clef-omni')).toBe('@cf/cloudflare/clef-omni');
    expect(resolveCloudflareModel('@cf/cloudflare/clef-2')).toBe('@cf/cloudflare/clef-2');
    expect(resolveCloudflareModel('@cf/cloudflare/clef-flash')).toBe('@cf/cloudflare/clef-flash');
    expect(resolveCloudflareModel('@cf/cloudflare/clef-next')).toBe('@cf/cloudflare/clef-next');
    expect(Object.keys(CLOUDFLARE_MODEL_ALIASES)).toEqual(['clef-2', 'clef', 'clef-flash', 'clef-omni']);
  });

  it('picks the context window of each known Clef model, by alias or full id, and falls back for unknown ids', () => {
    expect(limitsForCloudflareModel('@cf/cloudflare/clef-2')).toEqual({
      perQuestionTokens: 65_536,
      perRequestTokens: 65_536,
      questionsPerRequest: 64,
      optionsPerQuestion: 255,
    });
    expect(limitsForCloudflareModel('@cf/cloudflare/clef')).toEqual({
      perQuestionTokens: 65_536,
      perRequestTokens: 65_536,
      questionsPerRequest: 64,
      optionsPerQuestion: 255,
    });
    expect(limitsForCloudflareModel('@cf/cloudflare/clef-flash')).toEqual({
      perQuestionTokens: 24_576,
      perRequestTokens: 24_576,
      questionsPerRequest: 64,
      optionsPerQuestion: 255,
    });
    expect(limitsForCloudflareModel('@cf/cloudflare/clef-omni')).toEqual({
      perQuestionTokens: 64_000,
      perRequestTokens: 64_000,
      questionsPerRequest: 64,
      optionsPerQuestion: 255,
    });
    expect(limitsForCloudflareModel('@cf/cloudflare/clef-next')).toEqual(CLOUDFLARE_LIMITS);
  });

  it('builds the Workers AI REST endpoint with account id encoded and model path intact', () => {
    expect(cloudflareEndpoint('acct-123', '@cf/cloudflare/clef-2')).toBe(
      'https://api.cloudflare.com/client/v4/accounts/acct-123/ai/run/@cf/cloudflare/clef-2',
    );
    expect(cloudflareEndpoint('acct-123', '@cf/cloudflare/clef-flash')).toBe(
      'https://api.cloudflare.com/client/v4/accounts/acct-123/ai/run/@cf/cloudflare/clef-flash',
    );
  });
});

describe('toCloudflare', () => {
  it('keeps state as JSON, keys questions safely, and sends each with its framing and text', () => {
    const body = toCloudflare(request);
    expect(body.model).toBe('clef-2');
    expect(body.state).toEqual(request.state);
    expect(Object.keys(body.questions)).toEqual(['q0', 'q1', 'q2']);
    expect(body.questions.q0).toEqual({
      type: 'choice',
      instructions: `${request.instructions}\n\n${request.questions[0]!.text}`,
      criteria: { retry: 'Pass `retry`.', 'no-retry': 'Leave `retry` out.', none: NONE.description },
    });
    expect(body.questions.q1).toEqual({
      type: 'noul',
      instructions: `${request.instructions}\n\n${request.questions[1]!.text}`,
    });
    const own = { ...request, questions: [{ ...request.questions[1]!, instructions: 'Yes/no framing.' }] };
    expect(toCloudflare(own).questions.q0).toMatchObject({ instructions: `Yes/no framing.\n\n${request.questions[1]!.text}` });
  });

  it('uses an empty string for a bare option, and strips @cf/cloudflare/ for the payload model field', () => {
    const body = toCloudflare(request, '@cf/cloudflare/clef-flash');
    expect(body.model).toBe('clef-flash');
    expect((body.questions.q2 as { criteria: Record<string, string> }).criteria['get-head-put-delete']).toBe('');
    expect(toCloudflare(request, 'clef-2').model).toBe('clef-2');
    expect(toCloudflare(request, 'clef').model).toBe('clef');
    expect(toCloudflare(request, 'clef-omni').model).toBe('clef-omni');
  });
});

describe('fromCloudflare', () => {
  it('unwraps the Cloudflare envelope, maps wire keys back to SkillUnit ids, turns noul into yes and no, and reads usage and model', () => {
    expect(fromCloudflare(response, request)).toEqual({
      model: 'clef-2',
      usage: { inputTokens: 1820, outputTokens: 0 },
      answers: {
        'post-no-retry#1': { probabilities: { retry: 0.01, 'no-retry': 0.94, none: 0.05 } },
        'get-may-retry': { probabilities: { yes: 0.99, no: 1 - 0.99 } },
        'retry-methods-bare.2': { probabilities: { 'get-head-put-delete': 0.91, all: 0.02, none: 0.07 } },
      },
    });
  });

  it('falls back to the requested model id when the response omits model, and accepts unwrapped responses', () => {
    const bare: CloudflareResponse = {
      answers: { q0: { type: 'noul', probability: 0.8 } },
      usage: { input_tokens: 120 },
    };
    const one: DecisionRequest = { instructions: 'i', state: {}, questions: [{ id: 'q', text: 't' }] };
    expect(fromCloudflare(bare, one, 'clef-flash')).toEqual({
      model: '@cf/cloudflare/clef-flash',
      usage: { inputTokens: 120, outputTokens: 0 },
      answers: { q: { probabilities: { yes: 0.8, no: 1 - 0.8 } } },
    });
  });

  it('judges a choice on its top probability', () => {
    const spread: CloudflareResponse = {
      success: true,
      result: {
        answers: { q0: { type: 'choice', choice: 'choice', probabilities: { choice: 0.5, 'yes-no': 0.16, none: 0.34 }, confidence: 0.5 } },
        usage: { input_tokens: 10 },
      },
    };
    const one: DecisionRequest = { instructions: 'i', state: {}, questions: [{ id: 'pick', text: 't', options: [{ id: 'choice' }, { id: 'yes-no' }, NONE] }] };
    const test = { id: 'pick', scenarios: ['s'], question: 'q', options: { choice: null, 'yes-no': null }, expect: 'choice' };
    expect(judge(test, fromCloudflare(spread, one).answers.pick, DEFAULT_THRESHOLDS)).toMatchObject({ answer: 'choice', confidence: 0.5, pass: true });
  });

  it('reports a failed envelope, missing answers, and an unexpected answer type', () => {
    expect(() => fromCloudflare({ success: false, errors: [{ code: 3000, message: 'Input too long' }] }, request)).toThrow(
      'Cloudflare request failed: 3000: Input too long',
    );
    expect(() => fromCloudflare({}, request)).toThrow('Cloudflare returned no answers');
    expect(() => fromCloudflare({ result: { answers: { q0: response.result!.answers!.q0!, q1: response.result!.answers!.q1! } } }, request)).toThrow(
      'Cloudflare returned no answer for question retry-methods-bare.2',
    );
    expect(() =>
      fromCloudflare({ result: { answers: { q0: response.result!.answers!.q0!, q1: { type: 'score' }, q2: response.result!.answers!.q2! } } }, request),
    ).toThrow('Cloudflare answered question get-may-retry with a score answer');
  });
});

describe('errors', () => {
  it('retries a 5xx and a 429 for the rate, not a 429 for quota/neurons or a 4xx', () => {
    expect(retryable({ status: 503, code: 1000 })).toBe(true);
    expect(retryable({ status: 500, message: 'Internal error' })).toBe(true);
    expect(retryable({ status: 429, message: 'Rate limit exceeded' })).toBe(true);
    expect(retryable({ status: 429, message: 'Daily neurons quota exceeded' })).toBe(false);
    expect(retryable({ status: 400, code: 5006, message: 'Invalid input' })).toBe(false);
    expect(retryable({ status: 401, code: 10000, message: 'Authentication error' })).toBe(false);
    expect(retryable({ status: 404, code: 7000, message: 'No route for that URI' })).toBe(false);
  });

  it("gives the status and Cloudflare's text, and lists known Clef models on 404 or code 7000", () => {
    expect(errorMessage({ status: 404, code: 7000, message: 'No route for that URI' })).toBe(
      'Cloudflare 404 7000: No route for that URI. Known Clef models: `clef-2`, `clef`, `clef-flash`, `clef-omni` (or full `@cf/cloudflare/...` ids).',
    );
    expect(errorMessage({ status: 400, code: 5006, message: 'Input exceeds 65536 tokens.' })).toBe(
      'Cloudflare 400 5006: Input exceeds 65536 tokens.',
    );
  });

  it('redacts any Bearer token quoted in an error message', () => {
    const message = errorMessage({ status: 401, code: 10000, message: 'Invalid header Bearer cf_secret_token_12345' });
    expect(message).toBe('Cloudflare 401 10000: Invalid header Bearer …');
  });
});

describe('cloudflare', () => {
  it('builds without credentials, with the limits for the default model and each alias or full id', () => {
    const def = cloudflare();
    expect(def.id).toBe('cloudflare');
    expect(def.limits).toEqual(CLOUDFLARE_LIMITS);
    expect(def.limits.perRequestTokens).toBe(65_536);

    expect(cloudflare({ name: 'clef-2' }).limits.perRequestTokens).toBe(65_536);
    expect(cloudflare({ name: '@cf/cloudflare/clef-2' }).limits.perRequestTokens).toBe(65_536);
    expect(cloudflare({ name: 'clef' }).limits.perRequestTokens).toBe(65_536);
    expect(cloudflare({ name: 'clef-flash' }).limits.perRequestTokens).toBe(24_576);
    expect(cloudflare({ name: '@cf/cloudflare/clef-flash' }).limits.perRequestTokens).toBe(24_576);
    expect(cloudflare({ name: 'clef-omni' }).limits.perRequestTokens).toBe(64_000);
    expect(cloudflare({ name: '@cf/cloudflare/clef-omni' }).limits.perRequestTokens).toBe(64_000);
    expect(cloudflare({ name: '@cf/cloudflare/clef-future' }).limits).toEqual(CLOUDFLARE_LIMITS);
    expect(CLOUDFLARE_DEFAULT_MODEL).toBe('@cf/cloudflare/clef-2');
  });
});
