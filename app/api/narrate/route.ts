import { NextRequest, NextResponse } from 'next/server';
import { generateWithFallback } from '@/lib/llm';
import { apiError, apiLog } from '@/lib/server-log';

export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  const startedAt = Date.now();
  let body: Record<string, unknown>;
  try { body = await request.json(); } catch {
    apiError('narrate', 'invalid_json', { durationMs: Date.now() - startedAt });
    return NextResponse.json({ error: 'Request body must be valid JSON.' }, { status: 400 });
  }
  const { language, destination, distanceMeters, durationSeconds, steps, landmarks, landmarkReference } = body;
  const languageName = typeof language === 'string' && ['Kannada', 'Hindi', 'English'].includes(language) ? language : 'Kannada';
  apiLog('narrate', 'request_started', { language: languageName, hasDestination: Boolean(destination), stepCount: Array.isArray(steps) ? steps.length : 0, landmarkCount: Array.isArray(landmarks) ? landmarks.length : 0 });
  const system = `You are BolChaal, a concise spoken navigation assistant. Respond only in ${languageName}. Produce 2-4 short, natural sentences suitable for text-to-speech. Use ONLY the supplied route steps and landmarks. Never invent road names, turns, landmarks, traffic, or facts. If no landmarks are supplied, use the supplied route steps only. Mention the destination and approximate distance/time. Do not use markdown, lists, or emojis.`;
  try {
    const result = await generateWithFallback(system, JSON.stringify({ destination, distanceMeters, durationSeconds, steps: Array.isArray(steps) ? steps.slice(0, 5) : [], landmarks: Array.isArray(landmarks) ? landmarks : [], landmarkReference: landmarkReference || null }), { temperature: 0.25 });
    apiLog('narrate', 'completed', { provider: result.provider, durationMs: Date.now() - startedAt, responseCharacters: result.text.length });
    return NextResponse.json({ text: result.text, provider: result.provider });
  } catch (error) {
    apiError('narrate', 'failed', { durationMs: Date.now() - startedAt, reason: error instanceof Error ? error.message : 'unknown' });
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Could not generate spoken directions.' }, { status: 502 });
  }
}
