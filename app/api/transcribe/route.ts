import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) return NextResponse.json({ error: 'GROQ_API_KEY is not configured.' }, { status: 500 });
  const form = await request.formData();
  const audio = form.get('audio');
  const language = String(form.get('language') || '');
  if (!(audio instanceof File)) return NextResponse.json({ error: 'Audio file is required.' }, { status: 400 });

  const outgoing = new FormData();
  outgoing.append('file', audio, audio.name || 'recording.webm');
  outgoing.append('model', process.env.GROQ_STT_MODEL || 'whisper-large-v3-turbo');
  outgoing.append('response_format', 'json');
  if (language && language !== 'auto') outgoing.append('language', language);

  const response = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
    method: 'POST', headers: { Authorization: `Bearer ${apiKey}` }, body: outgoing
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) return NextResponse.json({ error: data?.error?.message || 'Speech transcription failed.' }, { status: response.status });
  return NextResponse.json({ text: data.text || '' });
}
