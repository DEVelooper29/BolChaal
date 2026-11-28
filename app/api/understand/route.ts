import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'nodejs';

const SYSTEM = `You are the intent parser for BolChaal, a voice-first navigation assistant. Return ONLY valid JSON with keys intent, destination, locality, language, clarification. Supported intents: GET_ROUTE, REPEAT_DIRECTIONS, GET_DISTANCE, CHANGE_DESTINATION, UNKNOWN. Extract the destination exactly as understood; do not invent a place. locality should be Siddapura, Bengaluru if the user says Siddapura or gives no locality and the app's default area is Siddapura. language must be one of Kannada, Hindi, English, or the language spoken. If no destination is clear, set intent UNKNOWN and ask one short clarification in the user's language. Do not provide navigation instructions.`;

export async function POST(request: NextRequest) {
  const { text, previousDestination } = await request.json();
  if (!text || typeof text !== 'string') return NextResponse.json({ error: 'Transcript is required.' }, { status: 400 });
  const base = (process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434').replace(/\/$/, '');
  const response = await fetch(`${base}/api/chat`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: process.env.OLLAMA_MODEL || 'qwen3:4b', stream: false, format: 'json',
      messages: [
        { role: 'system', content: SYSTEM },
        { role: 'user', content: JSON.stringify({ transcript: text, previousDestination: previousDestination || null }) }
      ], options: { temperature: 0.1 }
    }), cache: 'no-store'
  }).catch(() => null);
  if (!response) return NextResponse.json({ error: 'Cannot connect to Ollama. Is Ollama running?' }, { status: 502 });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) return NextResponse.json({ error: data?.error || 'Qwen request failed.' }, { status: response.status });
  try {
    const parsed = JSON.parse(data.message?.content || '{}');
    return NextResponse.json(parsed);
  } catch {
    return NextResponse.json({ error: 'Qwen returned invalid JSON.', raw: data.message?.content }, { status: 502 });
  }
}
