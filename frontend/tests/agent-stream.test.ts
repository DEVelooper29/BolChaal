import { describe, expect, it, vi } from 'vitest';
import { mergePreviewRoute, readAgentStream } from '@/lib/agentStream';
import type { RouteResult } from '@/types';

describe('agent SSE', () => {
  it('handles split frames, ignores wrong turn IDs, and resolves the final response', async () => {
    const frame = (event: string, payload: unknown, turnId = 'current') =>
      `event: ${event}\ndata: ${JSON.stringify({ turnId, payload })}\n\n`;
    const preview = { route: { routeId: 'route' }, destination: { id: 'destination' } };
    const data = frame('route_calculated', preview, 'old') + ': keep-alive\n\n'
      + frame('route_calculated', preview) + frame('landmarks_ready', preview)
      + frame('turn_completed', { status: 'route_ready' });
    const encoder = new TextEncoder();
    const response = new Response(new ReadableStream({
      start(controller) { for (let i = 0; i < data.length; i += 13) controller.enqueue(encoder.encode(data.slice(i, i + 13))); controller.close(); },
    }));
    const progress = vi.fn();
    expect(await readAgentStream(response, 'current', progress)).toEqual({ status: 'route_ready' });
    expect(progress.mock.calls.map(call => call[0])).toEqual(['route_calculated', 'landmarks_ready']);
  });

  it('rejects a disconnected stream without a final event', async () => {
    await expect(readAgentStream(new Response(': keep-alive\n\n'), 'current', vi.fn())).rejects.toThrow('before completion');
  });

  it('preserves geometry and landmark identity for the same route', () => {
    const previous = { routeId: 'a', geometry: [{ latitude: 0, longitude: 0 }], cumulativeDistances: [0], landmarks: [] } as unknown as RouteResult;
    const final = JSON.parse(JSON.stringify(previous)) as RouteResult;
    const merged = mergePreviewRoute(previous, final);
    expect(merged.geometry).toBe(previous.geometry);
    expect(merged.landmarks).toBe(previous.landmarks);
    expect(mergePreviewRoute(previous, { ...final, routeId: 'b' }).geometry).toBe(final.geometry);
  });
});
