import { describe, expect, it } from 'vitest';
import { errorMessage, fromGemini, gemini, GEMINI_DEFAULT_MODEL, GEMINI_LIMITS, GEMINI_MODELS, retryable, toGemini, type GeminiResponse } from './gemini.js';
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

/** Response in the shape of `POST /v1beta/decisions` for these three questions. */
const response: GeminiResponse = {
  answers: {
    q0: { type: 'choice', choice: 'no-retry', probabilities: { retry: 0.01, 'no-retry': 0.94, none: 0.05 }, confidence: 0.94 },
    q1: { type: 'noul', noul: 0.99, confidence: 0.99 },
    q2: { type: 'choice', choice: 'get-head-put-delete', probabilities: { 'get-head-put-delete': 0.91, all: 0.02, none: 0.07 }, confidence: 0.91 },
  },
  usage: { total_input_tokens: 1820, total_output_tokens: 0 },
};

describe('toGemini', () => {
  it('serializes the state as JSON text, keys questions safely, and sends each with its framing and text', () => {
    const body = toGemini(request);
    expect(body.model).toBe(GEMINI_DEFAULT_MODEL);
    expect(body.input).toBe(JSON.stringify(request.state));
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
    expect(toGemini(own).questions.q0).toMatchObject({ instructions: `Yes/no framing.\n\n${request.questions[1]!.text}` });
  });

  it('uses an empty string for a bare option, and passes the model name as written', () => {
    expect(GEMINI_DEFAULT_MODEL).toBe('gemini-decision-2');
    expect(GEMINI_MODELS).toEqual(['gemini-decision-2', 'gemini-decision-1']);
    const body = toGemini(request, 'gemini-decision-1');
    expect(body.model).toBe('gemini-decision-1');
    expect((body.questions.q2 as { criteria: Record<string, string> }).criteria['get-head-put-delete']).toBe('');
  });
});

describe('fromGemini', () => {
  it('maps wire keys back to SkillUnit ids, turns noul into yes and no, and reads usage and model', () => {
    expect(fromGemini(response, request)).toEqual({
      model: GEMINI_DEFAULT_MODEL,
      usage: { inputTokens: 1820, outputTokens: 0 },
      answers: {
        'post-no-retry#1': { probabilities: { retry: 0.01, 'no-retry': 0.94, none: 0.05 } },
        'get-may-retry': { probabilities: { yes: 0.99, no: 1 - 0.99 } },
        'retry-methods-bare.2': { probabilities: { 'get-head-put-delete': 0.91, all: 0.02, none: 0.07 } },
      },
    });
  });

  it('judges a choice on its top probability', () => {
    const spread: GeminiResponse = {
      answers: { q0: { type: 'choice', choice: 'choice', probabilities: { choice: 0.5, 'yes-no': 0.16, none: 0.34 }, confidence: 0.5 } },
      usage: { total_input_tokens: 10, total_output_tokens: 0 },
    };
    const one: DecisionRequest = { instructions: 'i', state: {}, questions: [{ id: 'pick', text: 't', options: [{ id: 'choice' }, { id: 'yes-no' }, NONE] }] };
    const test = { id: 'pick', scenarios: ['s'], question: 'q', options: { choice: null, 'yes-no': null }, expect: 'choice' };
    expect(judge(test, fromGemini(spread, one).answers.pick, DEFAULT_THRESHOLDS)).toMatchObject({ answer: 'choice', confidence: 0.5, pass: true });
  });

  it('reports a prompt block, missing answers, and an unexpected answer type', () => {
    expect(() => fromGemini({ prompt_feedback: { block_reason: 'SAFETY', block_reason_message: 'Blocked by policy.' } }, request)).toThrow(
      'Gemini blocked the request (SAFETY): Blocked by policy.',
    );
    expect(() => fromGemini({}, request)).toThrow('Gemini returned no answers');
    expect(() => fromGemini({ answers: { q0: response.answers!.q0!, q1: response.answers!.q1! } }, request)).toThrow(
      'Gemini returned no answer for question retry-methods-bare.2',
    );
    expect(() => fromGemini({ answers: { q0: response.answers!.q0!, q1: { type: 'score' }, q2: response.answers!.q2! } }, request)).toThrow(
      'Gemini answered question get-may-retry with a score answer',
    );
  });
});

describe('errors', () => {
  it('retries a 5xx and a 429 for the rate, not a 429 for daily quota or a 4xx', () => {
    expect(retryable({ status: 503, code: 'service_unavailable' })).toBe(true);
    expect(retryable({ status: 500, code: 'api_error' })).toBe(true);
    expect(retryable({ status: 429, code: 'rate_limit_exceeded' })).toBe(true);
    expect(retryable({ status: 429, code: 'too_many_requests' })).toBe(true);
    expect(retryable({ status: 429, code: 'quota_exceeded' })).toBe(false);
    expect(retryable({ status: 400, code: 'invalid_request' })).toBe(false);
    expect(retryable({ status: 402, code: 'payment_required' })).toBe(false);
    expect(retryable({ status: 404, code: 'model_not_found' })).toBe(false);
  });

  it("gives the status and Gemini's text, and lists known models on model_not_found", () => {
    expect(errorMessage({ status: 404, code: 'model_not_found', message: 'Model `gemini-4-hydrogen` is not supported for decisions.' })).toBe(
      'Gemini 404 model_not_found: Model `gemini-4-hydrogen` is not supported for decisions. Known Decisions API models: `gemini-decision-2`, `gemini-decision-1`.',
    );
    expect(errorMessage({ status: 404, code: 'NOT_FOUND', message: 'Model not found' })).toBe(
      'Gemini 404 NOT_FOUND: Model not found. Known Decisions API models: `gemini-decision-2`, `gemini-decision-1`.',
    );
    expect(errorMessage({ status: 400, code: 'invalid_request', message: 'Input exceeds 262144 tokens.' })).toBe(
      'Gemini 400 invalid_request: Input exceeds 262144 tokens.',
    );
  });

  it('keeps no part of a key an error message quotes', () => {
    const message = errorMessage({ status: 401, code: 'authentication', message: 'Invalid API key AIzaSyD1234567890_secretKeyValue passed in header.' });
    expect(message).toBe('Gemini 401 authentication: Invalid API key AIza… passed in header.');
  });
});

describe('gemini', () => {
  it('builds without a key, with the limits of the Decisions API', () => {
    const model = gemini();
    expect(model.id).toBe('gemini');
    expect(model.limits).toEqual(GEMINI_LIMITS);
    expect(model.limits).toMatchObject({ perQuestionTokens: 262_144, perRequestTokens: 262_144, questionsPerRequest: 1_000, optionsPerQuestion: 255 });
  });
});
