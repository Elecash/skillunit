/**
 * The `gemini` adapter: Google's Gemini Decisions API (`POST /v1beta/decisions`,
 * aistudio.google.com/docs/decisions-api). One `decide` call is one request, with plain
 * `fetch`. The state is serialized as JSON text (`input`), and each question carries its framing
 * and its own text, as the `typesafe` and `openai` adapters send them: a choice question becomes
 * a `choice` with `criteria`, a yes/no question a `noul`.
 *
 * Gemini requires question keys matching `[A-Za-z0-9_-]+` (up to 64 characters) and never shows
 * them to the model, so questions are keyed as `q0`, `q1`, … on the wire and mapped back to
 * SkillUnit's question ids (which may contain `#` or `.`) in `fromGemini`.
 */
import type { DecisionAnswer, DecisionModel, DecisionRequest, DecisionResult } from './types.js';

export const GEMINI_ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/decisions';

/** Default model for Google's Gemini Decisions API. */
export const GEMINI_DEFAULT_MODEL = 'gemini-decision-2';

/** Known models accepted by Google's Gemini Decisions API. */
export const GEMINI_MODELS = ['gemini-decision-2', 'gemini-decision-1'] as const;

/**
 * Limits of a request: 262,144 input tokens for `gemini-decision-2` and `gemini-decision-1`
 * (their model pages), 1,000 questions and 255 options per choice question (the Decisions API
 * reference). The endpoint has no limit per question apart from the request's.
 */
export const GEMINI_LIMITS = {
  perQuestionTokens: 262_144,
  perRequestTokens: 262_144,
  questionsPerRequest: 1_000,
  optionsPerQuestion: 255,
};

const TIMEOUT_MS = 60_000;
/** The longest `Retry-After` the one retry waits for; a longer one fails the request instead. */
const MAX_RETRY_WAIT_MS = 20_000;

export interface GeminiOptions {
  /** Model name (`gemini-decision-2`, `gemini-decision-1`, or another Decisions API id). Left out, `gemini-decision-2`. Passed as written. */
  name?: string;
}

// ---------------------------------------------------------------- the wire format

type Question =
  | { type: 'noul'; instructions: string }
  | { type: 'choice'; instructions: string; criteria: Record<string, string> };

export interface GeminiRequest {
  model: string;
  input: string;
  questions: Record<string, Question>;
}

type Answer =
  | { type: 'noul'; noul: number; confidence?: number }
  | { type: 'choice'; choice: string; probabilities: Record<string, number>; confidence?: number }
  | { type: string };

export interface GeminiResponse {
  model?: string;
  answers?: Record<string, Answer>;
  prompt_feedback?: { block_reason?: string; block_reason_message?: string };
  usage?: { total_input_tokens?: number; total_output_tokens?: number };
}

// ---------------------------------------------------------------- the two mappings

const wireKey = (index: number) => `q${index}`;

export function toGemini(request: DecisionRequest, model: string = GEMINI_DEFAULT_MODEL): GeminiRequest {
  const questions: Record<string, Question> = {};
  request.questions.forEach((q, i) => {
    const instructions = `${q.instructions ?? request.instructions}\n\n${q.text}`;
    questions[wireKey(i)] = q.options
      ? {
          type: 'choice',
          instructions,
          // Gemini expects a string for each option in `criteria`; `""` marks a self-explanatory id.
          criteria: Object.fromEntries(q.options.map((o) => [o.id, o.description ?? ''])),
        }
      : { type: 'noul', instructions };
  });
  return {
    model,
    input: JSON.stringify(request.state),
    questions,
  };
}

/**
 * Maps Gemini's keyed answers back to SkillUnit's question ids. A missing answer, an unexpected
 * answer type or a prompt block is an error, not a guess.
 */
export function fromGemini(body: GeminiResponse, request: DecisionRequest, model: string = GEMINI_DEFAULT_MODEL): DecisionResult {
  const block = body?.prompt_feedback?.block_reason;
  if (block) {
    const detail = body.prompt_feedback?.block_reason_message?.trim();
    throw new Error(`Gemini blocked the request (${block})${detail ? `: ${detail}` : ''}`);
  }
  if (!body?.answers || typeof body.answers !== 'object' || Array.isArray(body.answers)) {
    throw new Error('Gemini returned no answers');
  }
  const answers: Record<string, DecisionAnswer> = {};
  request.questions.forEach((q, i) => {
    const a = body.answers![wireKey(i)];
    if (!a) throw new Error(`Gemini returned no answer for question ${q.id}`);
    if (a.type === 'noul' && 'noul' in a && typeof a.noul === 'number') {
      answers[q.id] = { probabilities: { yes: a.noul, no: 1 - a.noul } };
    } else if (a.type === 'choice' && 'probabilities' in a && a.probabilities && typeof a.probabilities === 'object') {
      answers[q.id] = { probabilities: { ...a.probabilities } };
    } else {
      throw new Error(`Gemini answered question ${q.id} with a ${String(a.type)} answer`);
    }
  });
  return {
    answers,
    usage: {
      inputTokens: body.usage?.total_input_tokens ?? 0,
      outputTokens: body.usage?.total_output_tokens ?? 0,
    },
    model: body.model || model,
  };
}

// ---------------------------------------------------------------- errors and the one retry

interface GeminiError {
  status: number;
  code?: string | null;
  message?: string;
}

/**
 * Whether a failed request is worth one more try: a 5xx, or a 429 for the rate of requests. A
 * 429 for daily quota stays failed until the quota resets or changes.
 */
export function retryable(error: GeminiError): boolean {
  if (error.status >= 500) return true;
  if (error.status !== 429) return false;
  return error.code !== 'quota_exceeded' && !/quota|credit|billing/i.test(error.code ?? '');
}

/** The message a failed request becomes: the status and Gemini's own text, never the key. */
export function errorMessage(error: GeminiError): string {
  const text = (error.message?.trim() || 'no message').replace(/\bAIza[A-Za-z0-9_-]+/g, 'AIza…');
  const extra =
    error.code === 'model_not_found' || error.code === 'NOT_FOUND'
      ? `${text.endsWith('.') ? '' : '.'} Known Decisions API models: \`${GEMINI_MODELS.join('`, `')}\`.`
      : '';
  return `Gemini ${error.status}${error.code ? ` ${error.code}` : ''}: ${text}${extra}`;
}

async function parseError(res: Response): Promise<GeminiError> {
  const text = await res.text().catch(() => '');
  try {
    const e = (JSON.parse(text) as { error?: { message?: string; code?: string | number | null; status?: string | null } }).error;
    if (e) {
      const code = typeof e.code === 'string' ? e.code : typeof e.status === 'string' ? e.status : null;
      return { status: res.status, code, message: e.message ?? '' };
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

export function gemini(options: GeminiOptions = {}): DecisionModel {
  const model = options.name ?? GEMINI_DEFAULT_MODEL;
  return {
    id: 'gemini',
    limits: GEMINI_LIMITS,
    async decide(request) {
      // Read on first use, so a dry run needs no key.
      const key = process.env.GEMINI_API_KEY;
      if (!key) throw new Error('GEMINI_API_KEY is not set');
      const body = JSON.stringify(toGemini(request, model));
      const send = () =>
        fetch(GEMINI_ENDPOINT, {
          method: 'POST',
          headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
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
      return fromGemini((await res.json()) as GeminiResponse, request, model);
    },
  };
}
