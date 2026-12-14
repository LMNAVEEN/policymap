import { ANSWER_SCHEMA } from './request';

/**
 * Local models only by default: Ollama, or any server that speaks the OpenAI chat API
 * (LM Studio, llama.cpp, vLLM). All free to run.
 */
export type ProviderKind = 'ollama' | 'openai';

export interface ModelSettings {
  enabled: boolean;
  kind: ProviderKind;
  baseUrl: string;
  model: string;
}

export const DEFAULT_SETTINGS: ModelSettings = { enabled: false, kind: 'ollama', baseUrl: 'http://localhost:11434', model: '' };

export const DEFAULT_URL: Record<ProviderKind, string> = { ollama: 'http://localhost:11434', openai: 'http://localhost:1234' };

export interface ChatMessage {
  role: 'system' | 'user';
  content: string;
}

export class ProviderError extends Error {}

const TIMEOUT_MS = 120_000;

/** True when the server runs on this computer, so nothing leaves it. */
export function isLocal(baseUrl: string): boolean {
  try {
    const host = new URL(baseUrl).hostname;
    return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
  } catch {
    return false;
  }
}

const trimSlash = (u: string) => u.replace(/\/+$/, '');

async function call(url: string, init: RequestInit, signal?: AbortSignal): Promise<unknown> {
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: combined, headers: { 'Content-Type': 'application/json' } });
  } catch (e) {
    if (signal?.aborted) throw new ProviderError('Cancelled.');
    if (timeout.aborted) throw new ProviderError('The model took too long to answer.');
    throw new ProviderError(
      `Could not reach ${new URL(url).origin}. Is the model server running? ${
        url.includes('11434') ? 'For Ollama on another address, set OLLAMA_ORIGINS to allow this page.' : ''
      }`.trim(),
    );
  }
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new ProviderError(`The model server answered ${res.status}${body ? `: ${body.slice(0, 200)}` : ''}`);
  }
  return res.json();
}

export async function listModels(s: Pick<ModelSettings, 'kind' | 'baseUrl'>, signal?: AbortSignal): Promise<string[]> {
  const base = trimSlash(s.baseUrl);
  if (s.kind === 'ollama') {
    const data = (await call(`${base}/api/tags`, { method: 'GET' }, signal)) as { models?: { name: string }[] };
    return (data.models ?? []).map((m) => m.name).sort();
  }
  const data = (await call(`${base}/v1/models`, { method: 'GET' }, signal)) as { data?: { id: string }[] };
  return (data.data ?? []).map((m) => m.id).sort();
}

/** Sends the messages and returns the model's text. */
export async function complete(s: ModelSettings, messages: ChatMessage[], signal?: AbortSignal): Promise<string> {
  const base = trimSlash(s.baseUrl);
  if (!s.model) throw new ProviderError('Choose a model first.');
  if (s.kind === 'ollama') {
    const data = (await call(
      `${base}/api/chat`,
      {
        method: 'POST',
        body: JSON.stringify({ model: s.model, messages, stream: false, format: ANSWER_SCHEMA, options: { temperature: 0.1, num_ctx: 8192 } }),
      },
      signal,
    )) as { message?: { content?: string } };
    return data.message?.content ?? '';
  }
  const data = (await call(
    `${base}/v1/chat/completions`,
    { method: 'POST', body: JSON.stringify({ model: s.model, messages, temperature: 0.1 }) },
    signal,
  )) as { choices?: { message?: { content?: string } }[] };
  return data.choices?.[0]?.message?.content ?? '';
}
