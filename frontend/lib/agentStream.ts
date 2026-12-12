import type { AgentResponse, AgentTurn, Destination, RouteResult } from '@/types';

export type RoutePreview = { route: RouteResult; destination: Destination };
type Progress = (event: 'route_calculated' | 'landmarks_ready', preview: RoutePreview) => void;

export function mergePreviewRoute(previous: RouteResult | null | undefined, next: RouteResult): RouteResult {
  if (!previous || previous.routeId !== next.routeId) return next;
  // Geometry is immutable for a route ID. Keep references stable so landmark
  // enrichment never triggers a new map fit or a new route-draw animation.
  return { ...next, geometry: previous.geometry, cumulativeDistances: previous.cumulativeDistances,
    snappedStart: previous.snappedStart, snappedDestination: previous.snappedDestination,
    landmarks: JSON.stringify(previous.landmarks) === JSON.stringify(next.landmarks) ? previous.landmarks : next.landmarks };
}

export async function readAgentStream(response: Response, turnId: string, onProgress: Progress): Promise<AgentResponse> {
  if (!response.body) throw new Error('Missing response stream');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      let boundary: RegExpExecArray | null;
      while ((boundary = /\r?\n\r?\n/.exec(buffer))) {
        const frame = buffer.slice(0, boundary.index);
        buffer = buffer.slice(boundary.index + boundary[0].length);
        const lines = frame.split(/\r?\n/);
        const event = lines.find(line => line.startsWith('event:'))?.slice(6).trim();
        const data = lines.filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
        if (!event || !data) continue;
        const message = JSON.parse(data);
        if (message.turnId !== turnId) continue;
        if (event === 'turn_completed') return message.payload as AgentResponse;
        if (event === 'turn_error') throw new Error(message.payload?.detail || 'Agent stream failed');
        if (event === 'route_calculated' || event === 'landmarks_ready') {
          const preview = message.payload as RoutePreview;
          if (preview?.route?.routeId && preview.destination) onProgress(event, preview);
        }
      }
      if (done) throw new Error('Agent stream ended before completion');
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export async function requestAgentTurn(turn: AgentTurn, stream: boolean, onProgress: Progress, send: (path: string, init?: RequestInit) => Promise<Response> = fetch): Promise<AgentResponse> {
  const options: RequestInit = { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Request-ID': turn.turnId }, body: JSON.stringify(turn) };
  // Older deployments may not yet have the new endpoint. Do not replay
  // arbitrary failures: the existing Retry action reuses the same turn ID.
  let response = await send(stream ? '/agent/turn/stream' : '/agent/turn', options);
  if (stream && [404, 405].includes(response.status)) response = await send('/agent/turn', options);
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(body?.error || body?.detail || 'Navigation assistant unavailable.');
  }
  return response.headers.get('content-type')?.includes('text/event-stream')
    ? readAgentStream(response, turn.turnId, onProgress)
    : response.json() as Promise<AgentResponse>;
}
