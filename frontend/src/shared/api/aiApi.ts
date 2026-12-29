import type { AiRuntimeSettings } from '../../types/erd';
import { authFetch, parseError } from './client';

/** Ask the AI about a picture (data URL). */
export async function explainImageApi(image: string, ai: AiRuntimeSettings): Promise<string> {
  const res = await authFetch('/api/v1/ai/explain', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      image,
      provider: ai.provider,
      api_key: ai.apiKey.trim() || null,
      ai_model: ai.aiModel.trim() || null,
    }),
  });
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi hỏi AI'));
  return ((await res.json()) as { text: string }).text;
}

export interface ExplainPrompt {
  prompt: string;
  default_prompt: string;
}

export async function fetchExplainPrompt(): Promise<ExplainPrompt> {
  const res = await authFetch('/api/v1/ai/explain-prompt');
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi tải prompt'));
  return (await res.json()) as ExplainPrompt;
}

export async function updateExplainPrompt(prompt: string): Promise<void> {
  const res = await authFetch('/api/v1/ai/explain-prompt', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt }),
  });
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi lưu prompt'));
}
