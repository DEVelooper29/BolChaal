import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  const { language, destination, distanceMeters, durationSeconds, steps, landmarks, landmarkReference } = await request.json();
  const base = (process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434').replace(/\/$/, '');
  const languageName = ['Kannada', 'Hindi', 'English'].includes(language) ? language : 'Kannada';
  const system = `You are BolChaal, a concise spoken navigation assistant. Respond only in ${languageName}. Produce 2-4 short, natural sentences suitable for text-to-speech. Use ONLY the supplied route steps and landmarks. Never invent road names, turns, landmarks, traffic, or facts. If no landmarks are supplied, use the supplied route steps only. Mention the destination and approximate distance/time. Do not use markdown, lists, or emojis.`;
  const response = await fetch(`${base}/api/chat`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: process.env.OLLAMA_MODEL || 'qwen3:4b', stream: false, messages: [
      { role: 'system', content: system },
      { role: 'user', content: JSON.stringify({ destination, distanceMeters, durationSeconds, steps: (steps || []).slice(0, 5), landmarks: landmarks || [], landmarkReference: landmarkReference || null }) }
    ], options: { temperature: 0.25 }
    }), cache: 'no-store'
  }).catch(() => null);
  if (!response) return NextResponse.json({ error: 'Cannot connect to Ollama for spoken directions.' }, { status: 502 });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) return NextResponse.json({ error: data?.error || 'Could not generate spoken directions.' }, { status: response.status });
  const text = String(data.message?.content || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();
  if (!text) return NextResponse.json({ error: 'Qwen returned an empty navigation response.' }, { status: 502 });
  return NextResponse.json({ text });
}
