/**
 * The `typesafe` adapter: TypeSafe's System One API (`POST /v1/systemone`, docs.typesafe.ai).
 * One `decide` call is one request, with plain `fetch`. Each question carries its framing and
 * its own text; a choice question becomes a `choice` with the options as criteria, a yes/no
 * question a `noul`.
 */
import type { DecisionAnswer, DecisionModel, DecisionRequest, DecisionResult } from './types.js';

export const TYPESAFE_DEFAULT_BASE_URL = 'https://api.typesafe.ai';
export const TYPESAFE_DEFAULT_MODEL = 'jev-latest';

const TIMEOUT_MS = 60_000;
const MAX_RETRY_WAIT_MS = 20_000;

export type TypeSafeQuestion =
  | { type: 'choice'; instructions: { framing: string; question: string }; criteria: Record<string, string | null> }
  | { type: 'noul'; instructions: { framing: string; question: string } };

export interface TypeSafeRequest {
  state: Record<string, unknown>;
  questions: Record<string, TypeSafeQuestion>;
  model?: string;
}

export type TypeSafeAnswer =
  | { type: 'choice'; choice: string; confidence?: number; probabilities: Record<string, number> }
  | { type: 'noul'; noul: number };

export interface TypeSafeResponse {
  model: string;
  usage: { input_tokens: number; output_tokens: number };
  answers: Record<string, TypeSafeAnswer>;
}

export interface TypeSafeClientLike {
  systemOne(request: TypeSafeRequest): Promise<TypeSafeResponse>;
}

export interface TypeSafeOptions {
  /** Model name, such as `jev-latest`. Left out, `TYPESAFE_DEFAULT_MODEL` or `jev-latest`. */
  name?: string;
  /** For tests: a client to use instead of calling `POST /v1/systemone` with `TYPESAFE_API_KEY`. */
  client?: TypeSafeClientLike;
}

/**
 * TypeSafe's token limits for a request (docs.typesafe.ai/models): the state plus the longest
 * question, and the state plus every question.
 */
export const TYPESAFE_LIMITS = { perQuestionTokens: 32_000, perRequestTokens: 64_000 };

function retryable(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

function retryAfterMs(res: Response): number {
  const ms = Number(res.headers.get('retry-after-ms'));
  if (res.headers.has('retry-after-ms') && Number.isFinite(ms) && ms >= 0) return ms;
  const seconds = Number(res.headers.get('retry-after'));
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 1000;
}

async function formatError(res: Response): Promise<string> {
  const text = await res.text().catch(() => '');
  try {
    const parsed = JSON.parse(text) as { error?: string | { message?: string }; message?: string; detail?: string | { message?: string } };
    const detail =
      typeof parsed.error === 'string'
        ? parsed.error
        : typeof parsed.error?.message === 'string'
          ? parsed.error.message
          : typeof parsed.message === 'string'
            ? parsed.message
            : typeof parsed.detail === 'string'
              ? parsed.detail
              : typeof parsed.detail?.message === 'string'
                ? parsed.detail.message
                : undefined;
    if (detail) return `TypeSafe ${res.status}: ${detail}`;
  } catch {
    // non-JSON response from a gateway or proxy
  }
  return `TypeSafe ${res.status}: ${(text.trim() || 'no message').slice(0, 500)}`;
}

async function sendSystemOne(payload: TypeSafeRequest): Promise<TypeSafeResponse> {
  const key = process.env.TYPESAFE_API_KEY?.trim();
  if (!key) throw new Error('TYPESAFE_API_KEY is not set');
  const baseURL = (process.env.TYPESAFE_BASE_URL?.trim() || TYPESAFE_DEFAULT_BASE_URL).replace(/\/+$/, '');
  const model = payload.model ?? process.env.TYPESAFE_DEFAULT_MODEL?.trim() ?? TYPESAFE_DEFAULT_MODEL;
  const body = JSON.stringify({ ...payload, model });
  const send = () =>
    fetch(`${baseURL}/v1/systemone`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });

  let res = await send();
  if (!res.ok) {
    const wait = retryAfterMs(res);
    if (!retryable(res.status) || wait > MAX_RETRY_WAIT_MS) throw new Error(await formatError(res));
    await new Promise((r) => setTimeout(r, wait));
    res = await send();
    if (!res.ok) throw new Error(await formatError(res));
  }
  return (await res.json()) as TypeSafeResponse;
}

export function typesafe(options: TypeSafeOptions = {}): DecisionModel {
  return {
    id: 'typesafe',
    limits: TYPESAFE_LIMITS,
    async decide(request) {
      const payload = toTypeSafe(request, options.name);
      const result = options.client ? await options.client.systemOne(payload) : await sendSystemOne(payload);
      const answers: Record<string, DecisionAnswer> = {};
      for (const [id, answer] of Object.entries(result.answers)) {
        if (answer.type === 'choice') {
          answers[id] = { probabilities: { ...answer.probabilities } };
        } else if (answer.type === 'noul') {
          answers[id] = { probabilities: { yes: answer.noul, no: 1 - answer.noul } };
        }
      }
      return {
        answers,
        usage: { inputTokens: result.usage.input_tokens, outputTokens: result.usage.output_tokens },
        model: result.model,
      } satisfies DecisionResult;
    },
  };
}

export function toTypeSafe(request: DecisionRequest, model?: string): TypeSafeRequest {
  const questions: Record<string, TypeSafeQuestion> = {};
  for (const q of request.questions) {
    const instructions = { framing: q.instructions ?? request.instructions, question: q.text };
    questions[q.id] = q.options
      ? { type: 'choice', instructions, criteria: Object.fromEntries(q.options.map((o) => [o.id, o.description ?? null])) }
      : { type: 'noul', instructions };
  }
  return { state: request.state, questions, ...(model ? { model } : {}) };
}
