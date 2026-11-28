import { NextRequest, NextResponse } from 'next/server';
import { apiError, apiLog } from '@/lib/server-log';

export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  const startedAt = Date.now();
  apiLog('transcribe', 'request_started');
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) {
    apiError('transcribe', 'configuration_missing', { variable: 'GROQ_API_KEY' });
    return NextResponse.json({ error: 'GROQ_API_KEY is not configured.' }, { status: 500 });
  }
  let form: FormData;
  try { form = await request.formData(); } catch {
    apiError('transcribe', 'invalid_form_data', { durationMs: Date.now() - startedAt });
    return NextResponse.json({ error: 'Request must use multipart form data.' }, { status: 400 });
  }
  const audio = form.get('audio');
  const language = String(form.get('language') || '');
  if (!(audio instanceof File)) {
    apiError('transcribe', 'audio_missing', { durationMs: Date.now() - startedAt });
    return NextResponse.json({ error: 'Audio file is required.' }, { status: 400 });
  }

  const model = process.env.GROQ_STT_MODEL || 'whisper-large-v3-turbo';
  apiLog('transcribe', 'audio_received', { bytes: audio.size, mimeType: audio.type || 'unknown', language: language || 'auto', model });

  const outgoing = new FormData();
  outgoing.append('file', audio, audio.name || 'recording.webm');
  outgoing.append('model', model);
  outgoing.append('response_format', 'json');
  if (language && language !== 'auto') outgoing.append('language', language);

  let response: Response;
  try {
    response = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
      method: 'POST', headers: { Authorization: `Bearer ${apiKey}` }, body: outgoing, signal: AbortSignal.timeout(30_000)
    });
  } catch (error) {
    apiError('transcribe', 'groq_network_error', { durationMs: Date.now() - startedAt, reason: error instanceof Error ? error.name : 'unknown' });
    return NextResponse.json({ error: 'Speech transcription service is unavailable.' }, { status: 502 });
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    apiError('transcribe', 'groq_failed', { status: response.status, durationMs: Date.now() - startedAt });
    return NextResponse.json({ error: data?.error?.message || 'Speech transcription failed.' }, { status: response.status });
  }
  apiLog('transcribe', 'completed', { status: response.status, durationMs: Date.now() - startedAt, transcriptCharacters: String(data.text || '').length });
  return NextResponse.json({ text: data.text || '' });
}
