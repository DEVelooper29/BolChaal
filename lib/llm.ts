type GenerateOptions = { json?: boolean; temperature?: number; validate?: (text: string) => boolean };

/** Try Groq first, then the configured local Ollama model on provider or output failure. */
export async function generateWithFallback(system: string, user: string, options: GenerateOptions = {}) {
  const model = process.env.GROQ_LLM_MODEL || 'openai/gpt-oss-20b';
  const key = process.env.GROQ_API_KEY;
  const groqStartedAt = Date.now();
  if (key) {
    console.info(`[llm] groq_request_started model=${model} json=${Boolean(options.json)}`);
    try {
      const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, temperature: options.temperature ?? 0.2, ...(options.json ? { response_format: { type: 'json_object' } } : {}), messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }),
        signal: AbortSignal.timeout(20_000), cache: 'no-store'
      });
      if (response.ok) {
        const data = await response.json();
        const text = String(data.choices?.[0]?.message?.content || '').trim();
        if (text && (!options.validate || options.validate(text))) {
          console.info(`[llm] provider=groq model=${model} durationMs=${Date.now() - groqStartedAt}`);
          return { text, provider: 'groq' as const };
        }
        console.warn(`[llm] Groq returned empty or invalid output; falling back to Ollama. model=${model}`);
      } else {
        console.warn(`[llm] Groq request failed; falling back to Ollama. model=${model} status=${response.status} durationMs=${Date.now() - groqStartedAt}`);
      }
    } catch (error) {
      const reason = error instanceof Error ? `${error.name}: ${error.message}` : 'unknown error';
      console.warn(`[llm] Groq request errored; falling back to Ollama. model=${model} durationMs=${Date.now() - groqStartedAt} reason=${reason}`);
    }
  } else {
    console.warn('[llm] GROQ_API_KEY is missing; using Ollama fallback.');
  }

  const base = (process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434').replace(/\/$/, '');
  const localModel = process.env.OLLAMA_MODEL || 'qwen3:4b';
  const localStartedAt = Date.now();
  try {
    console.info(`[llm] ollama_fallback_started model=${localModel} json=${Boolean(options.json)}`);
    const response = await fetch(`${base}/api/chat`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: localModel, stream: false, ...(options.json ? { format: 'json' } : {}), messages: [{ role: 'system', content: system }, { role: 'user', content: user }], options: { temperature: options.temperature ?? 0.2 } }),
      signal: AbortSignal.timeout(90_000), cache: 'no-store'
    });
    if (!response.ok) {
      console.error(`[llm] Ollama request failed. model=${localModel} status=${response.status} durationMs=${Date.now() - localStartedAt}`);
      throw new Error('Local Ollama request failed. Check that Ollama is running and the configured model is installed.');
    }
    const data = await response.json();
    const text = String(data.message?.content || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();
    if (!text || (options.validate && !options.validate(text))) throw new Error('Both Groq and the local model returned unusable output.');
    console.info(`[llm] provider=ollama model=${localModel} durationMs=${Date.now() - localStartedAt}`);
    return { text, provider: 'ollama' as const };
  } catch (error) {
    const reason = error instanceof Error ? `${error.name}: ${error.message}` : 'unknown error';
    console.error(`[llm] Ollama fallback failed. model=${localModel} durationMs=${Date.now() - localStartedAt} reason=${reason}`);
    throw error;
  }
}
