/**
 * The `cloudflare` adapter: Cloudflare Workers AI Clef decision models
 * (`POST /client/v4/accounts/{account_id}/ai/run/{model}`, developers.cloudflare.com/workers-ai/models/clef-2).
 * One `decide` call is one request, with plain `fetch`. Each question carries its framing and its
 * own text, as the other adapters send them: a choice question becomes a `choice` with `criteria`,
 * a yes/no question a `noul`.
 *
 * Clef restricts question keys to `[A-Za-z0-9_.-]` (up to 100 characters), so questions are keyed
 * as `q0`, `q1`, … on the wire and mapped back to SkillUnit's question ids (which may contain `#`)
 * in `fromCloudflare`.
 */
import type { DecisionAnswer, DecisionModel, DecisionRequest, DecisionResult } from './types.js';

export const CLOUDFLARE_API_BASE = 'https://api.cloudflare.com/client/v4';

export const CLOUDFLARE_DEFAULT_MODEL = '@cf/cloudflare/clef-2';

/** Short names accepted in `model.name` / `--model`, resolved to their Workers AI model id. */
export const CLOUDFLARE_MODEL_ALIASES: Readonly<Record<string, string>> = {
  'clef-2': '@cf/cloudflare/clef-2',
  clef: '@cf/cloudflare/clef',
  'clef-flash': '@cf/cloudflare/clef-flash',
  'clef-omni': '@cf/cloudflare/clef-omni',
};

const CLEF_QUESTION_LIMITS = { questionsPerRequest: 64, optionsPerQuestion: 255 };

/**
 * Context windows for the Clef models on Workers AI (developers.cloudflare.com/workers-ai/models):
 * 65,536 input tokens for `@cf/cloudflare/clef-2` and `@cf/cloudflare/clef`, 24,576 for
 * `@cf/cloudflare/clef-flash`, and 64,000 for `@cf/cloudflare/clef-omni`, with 64 questions and
 * 255 options per choice question.
 */
export const CLOUDFLARE_MODEL_LIMITS: Readonly<Record<string, DecisionModel['limits']>> = {
  '@cf/cloudflare/clef-2': { perQuestionTokens: 65_536, perRequestTokens: 65_536, ...CLEF_QUESTION_LIMITS },
  '@cf/cloudflare/clef': { perQuestionTokens: 65_536, perRequestTokens: 65_536, ...CLEF_QUESTION_LIMITS },
  '@cf/cloudflare/clef-flash': { perQuestionTokens: 24_576, perRequestTokens: 24_576, ...CLEF_QUESTION_LIMITS },
  '@cf/cloudflare/clef-omni': { perQuestionTokens: 64_000, perRequestTokens: 64_000, ...CLEF_QUESTION_LIMITS },
};

/** Limits of the default model (`@cf/cloudflare/clef-2`), and the fallback for unknown `@cf/...` ids. */
export const CLOUDFLARE_LIMITS: DecisionModel['limits'] = CLOUDFLARE_MODEL_LIMITS[CLOUDFLARE_DEFAULT_MODEL]!;

const TIMEOUT_MS = 60_000;
/** The longest `Retry-After` the one retry waits for; a longer one fails the request instead. */
const MAX_RETRY_WAIT_MS = 20_000;

export interface CloudflareOptions {
  /** Model name or short alias (`clef-2`, `clef`, `clef-flash`, `clef-omni`, or a full `@cf/...` id). Left out, `@cf/cloudflare/clef-2`. */
  name?: string;
}

/** Resolves a short alias (`clef-2`, `clef`, `clef-flash`, `clef-omni`) to its Workers AI id, or passes a full id through as written. */
export function resolveCloudflareModel(name?: string): string {
  if (!name) return CLOUDFLARE_DEFAULT_MODEL;
  return Object.hasOwn(CLOUDFLARE_MODEL_ALIASES, name) ? CLOUDFLARE_MODEL_ALIASES[name]! : name;
}

/** Limits for a resolved Workers AI model id, falling back to `CLOUDFLARE_LIMITS` for unknown ids. */
export function limitsForCloudflareModel(model: string): DecisionModel['limits'] {
  return Object.hasOwn(CLOUDFLARE_MODEL_LIMITS, model) ? CLOUDFLARE_MODEL_LIMITS[model]! : CLOUDFLARE_LIMITS;
}

export function cloudflareEndpoint(accountId: string, model: string = CLOUDFLARE_DEFAULT_MODEL): string {
  return `${CLOUDFLARE_API_BASE}/accounts/${encodeURIComponent(accountId)}/ai/run/${model}`;
}

// ---------------------------------------------------------------- the wire format

type Question =
  | { type: 'noul'; instructions: string }
  | { type: 'choice'; instructions: string; criteria: Record<string, string> };

export interface CloudflareRequest {
  model: string;
  state: Record<string, unknown>;
  questions: Record<string, Question>;
}

type Answer =
  | { type: 'noul'; noul?: number; probability?: number; confidence?: number }
  | { type: 'choice'; choice?: string; probabilities?: Record<string, number>; confidence?: number }
  | { type?: string };

export interface CloudflareResult {
  model?: string;
  answers?: Record<string, Answer>;
  usage?: { input_tokens?: number; output_tokens?: number };
}

export interface CloudflareResponse {
  success?: boolean;
  errors?: { code?: number; message?: string }[];
  result?: CloudflareResult;
  model?: string;
  answers?: Record<string, Answer>;
  usage?: { input_tokens?: number; output_tokens?: number };
}

// ---------------------------------------------------------------- the two mappings

const wireKey = (index: number) => `q${index}`;

/** Short model label sent inside the Clef payload (`clef-2`, `clef`, `clef-flash`, `clef-omni`), or the id as written for other paths. */
const payloadModelName = (model: string) => model.replace(/^@cf\/cloudflare\//, '');

export function toCloudflare(request: DecisionRequest, model: string = CLOUDFLARE_DEFAULT_MODEL): CloudflareRequest {
  const resolved = resolveCloudflareModel(model);
  const questions: Record<string, Question> = {};
  request.questions.forEach((q, i) => {
    const instructions = `${q.instructions ?? request.instructions}\n\n${q.text}`;
    questions[wireKey(i)] = q.options
      ? {
          type: 'choice',
          instructions,
          criteria: Object.fromEntries(q.options.map((o) => [o.id, o.description ?? ''])),
        }
      : { type: 'noul', instructions };
  });
  return {
    model: payloadModelName(resolved),
    state: request.state,
    questions,
  };
}

/**
 * Unwraps Cloudflare's `{ success, result, errors }` envelope and maps keyed answers back to
 * SkillUnit's question ids. A missing answer, an unexpected answer type or a failed envelope is
 * an error, not a guess.
 */
export function fromCloudflare(body: CloudflareResponse, request: DecisionRequest, model: string = CLOUDFLARE_DEFAULT_MODEL): DecisionResult {
  if (body?.success === false) {
    const detail = body.errors?.map((e) => (e.code !== undefined ? `${e.code}: ${e.message ?? 'error'}` : e.message)).filter(Boolean).join('; ');
    throw new Error(`Cloudflare request failed${detail ? `: ${detail}` : ''}`);
  }
  const payload: CloudflareResult = body?.result && typeof body.result === 'object' ? body.result : body;
  if (!payload?.answers || typeof payload.answers !== 'object' || Array.isArray(payload.answers)) {
    throw new Error('Cloudflare returned no answers');
  }
  const answers: Record<string, DecisionAnswer> = {};
  request.questions.forEach((q, i) => {
    const a = payload.answers![wireKey(i)];
    if (!a) throw new Error(`Cloudflare returned no answer for question ${q.id}`);
    if (a.type === 'noul' && ('noul' in a || 'probability' in a)) {
      const p = typeof a.noul === 'number' ? a.noul : typeof a.probability === 'number' ? a.probability : undefined;
      if (p === undefined) throw new Error(`Cloudflare answered question ${q.id} with no noul probability`);
      answers[q.id] = { probabilities: { yes: p, no: 1 - p } };
    } else if (a.type === 'choice' && 'probabilities' in a && a.probabilities && typeof a.probabilities === 'object') {
      answers[q.id] = { probabilities: { ...a.probabilities } };
    } else {
      throw new Error(`Cloudflare answered question ${q.id} with a ${String(a.type)} answer`);
    }
  });
  return {
    answers,
    usage: {
      inputTokens: payload.usage?.input_tokens ?? 0,
      outputTokens: payload.usage?.output_tokens ?? 0,
    },
    model: payload.model || resolveCloudflareModel(model),
  };
}

// ---------------------------------------------------------------- errors and the one retry

interface CloudflareError {
  status: number;
  code?: number | string | null;
  message?: string;
}

/**
 * Whether a failed request is worth one more try: a 5xx, or a 429 for the rate of requests. A
 * 429 for quota, billing or daily neuron limits stays failed until the account changes or resets.
 */
export function retryable(error: CloudflareError): boolean {
  if (error.status >= 500) return true;
  if (error.status !== 429) return false;
  return !/quota|credit|billing|daily limit|neurons/i.test(`${error.code ?? ''} ${error.message ?? ''}`);
}

/** The message a failed request becomes: the status and Cloudflare's own text, never the token. */
export function errorMessage(error: CloudflareError): string {
  const text = (error.message?.trim() || 'no message').replace(/\bBearer\s+[A-Za-z0-9_.-]+/gi, 'Bearer …');
  const unknownModel = error.status === 404 || error.code === 7000 || /no route|model.*not found/i.test(text);
  const extra = unknownModel
    ? `${text.endsWith('.') ? '' : '.'} Known Clef models: \`${Object.keys(CLOUDFLARE_MODEL_ALIASES).join('`, `')}\` (or full \`@cf/cloudflare/...\` ids).`
    : '';
  return `Cloudflare ${error.status}${error.code !== undefined && error.code !== null ? ` ${error.code}` : ''}: ${text}${extra}`;
}

async function parseError(res: Response): Promise<CloudflareError> {
  const text = await res.text().catch(() => '');
  try {
    const parsed = JSON.parse(text) as { errors?: { code?: number | string; message?: string }[]; error?: string };
    const first = parsed.errors?.[0];
    if (first) {
      return { status: res.status, code: first.code ?? null, message: first.message ?? '' };
    }
    if (typeof parsed.error === 'string') {
      return { status: res.status, message: parsed.error };
    }
  } catch {
    // not JSON: a proxy or a gateway answered
  }
  return { status: res.status, message: text.slice(0, 500) };
}

function retryAfterMs(res: Response): number {
  const seconds = Number(res.headers.get('retry-after'));
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 1000;
}

// ---------------------------------------------------------------- the adapter

export function cloudflare(options: CloudflareOptions = {}): DecisionModel {
  const model = resolveCloudflareModel(options.name);
  return {
    id: 'cloudflare',
    limits: limitsForCloudflareModel(model),
    async decide(request) {
      // Read on first use, so a dry run needs no credentials.
      const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
      const token = process.env.CLOUDFLARE_API_TOKEN;
      const missing = [!accountId && 'CLOUDFLARE_ACCOUNT_ID', !token && 'CLOUDFLARE_API_TOKEN'].filter(Boolean);
      if (missing.length) throw new Error(`${missing.join(' and ')} ${missing.length === 1 ? 'is' : 'are'} not set`);

      const endpoint = cloudflareEndpoint(accountId!, model);
      const body = JSON.stringify(toCloudflare(request, model));
      const send = () =>
        fetch(endpoint, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body,
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });

      let res = await send();
      if (!res.ok) {
        const error = await parseError(res);
        const wait = retryAfterMs(res);
        if (!retryable(error) || wait > MAX_RETRY_WAIT_MS) throw new Error(errorMessage(error));
        await new Promise((r) => setTimeout(r, wait));
        res = await send();
        if (!res.ok) throw new Error(errorMessage(await parseError(res)));
      }
      return fromCloudflare((await res.json()) as CloudflareResponse, request, model);
    },
  };
}
