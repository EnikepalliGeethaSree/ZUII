import type { Env } from '../env';
import { fetchJson, type Fetcher } from '../http';
import type { AiProvider } from './types';

/** Works with any OpenAI-compatible endpoint; set AI_BASE_URL and GROQ_MODEL to switch provider. */
export function groq(env: Env, f: Fetcher): AiProvider {
  const chat = async (messages: unknown[], extra: object) => {
    const j = await fetchJson(f, 'AI', `${env.groqUrl}/chat/completions`, { method: 'POST', timeoutMs: 15000, tries: 1, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.groqKey}` }, body: JSON.stringify({ model: env.groqModel, messages, ...extra }) });
    return String(j.choices?.[0]?.message?.content ?? '');
  };
  return {
    json: async (system, user) => JSON.parse(await chat([{ role: 'system', content: system }, { role: 'user', content: user }], { temperature: 0, response_format: { type: 'json_object' } })),
    text: (system, turns) => chat([{ role: 'system', content: system }, ...turns], { temperature: 0.5, max_completion_tokens: 700 }),
  };
}
