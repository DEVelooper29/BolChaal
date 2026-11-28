import { NextRequest, NextResponse } from 'next/server';
import { generateWithFallback } from '@/lib/llm';
import { apiError, apiLog } from '@/lib/server-log';

export const runtime = 'nodejs';

const SYSTEM = `You are the intent parser for BolChaal, a voice-first navigation assistant. Return ONLY valid JSON with keys intent, destination, locality, language, clarification. Supported intents: GET_ROUTE, REPEAT_DIRECTIONS, GET_DISTANCE, CHANGE_DESTINATION, UNKNOWN. Extract the destination exactly as understood; do not invent a place. locality should be Siddapura, Bengaluru if the user says Siddapura or gives no locality and the app's default area is Siddapura. language must be one of Kannada, Hindi, English, or the language spoken. If no destination is clear, set intent UNKNOWN and ask one short clarification in the user's language. Do not provide navigation instructions.`;

export async function POST(request: NextRequest) {
  const startedAt = Date.now();
  apiLog('understand', 'request_started');
  let body: { text?: unknown; previousDestination?: string | null };
  try {
    body = await request.json();
  } catch {
    apiError('understand', 'invalid_json', { durationMs: Date.now() - startedAt });
    return NextResponse.json({ error: 'Request body must be valid JSON.' }, { status: 400 });
  }
  const { text, previousDestination } = body;
  if (!text || typeof text !== 'string') {
    apiError('understand', 'transcript_missing', { durationMs: Date.now() - startedAt });
    return NextResponse.json({ error: 'Transcript is required.' }, { status: 400 });
  }
  apiLog('understand', 'transcript_received', { characters: text.length, hasPreviousDestination: Boolean(previousDestination) });
  try {
    const { text: output, provider } = await generateWithFallback(SYSTEM, JSON.stringify({ transcript: text, previousDestination: previousDestination || null }), {
      json: true, temperature: 0.1,
      validate: (output) => { try { JSON.parse(output); return true; } catch { return false; } }
    });
    const parsed = JSON.parse(output);
    parsed.provider = provider;
    apiLog('understand', 'completed', { provider, intent: typeof parsed.intent === 'string' ? parsed.intent : 'unknown', durationMs: Date.now() - startedAt });
    return NextResponse.json(parsed);
  } catch (error) {
    apiError('understand', 'failed', { durationMs: Date.now() - startedAt, reason: error instanceof Error ? error.message : 'unknown' });
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Could not understand the request.' }, { status: 502 });
  }
}
