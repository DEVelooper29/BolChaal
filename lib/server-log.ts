type LogFields = Record<string, string | number | boolean | null | undefined>;

function fields(values: LogFields) {
  return Object.entries(values)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => `${key}=${String(value)}`)
    .join(' ');
}

/** Server logs intentionally exclude API keys, audio, full transcripts, and coordinates. */
export function apiLog(route: string, event: string, values: LogFields = {}) {
  console.info(`[api:${route}] ${event}${Object.keys(values).length ? ` ${fields(values)}` : ''}`);
}

export function apiError(route: string, event: string, values: LogFields = {}) {
  console.error(`[api:${route}] ${event}${Object.keys(values).length ? ` ${fields(values)}` : ''}`);
}
