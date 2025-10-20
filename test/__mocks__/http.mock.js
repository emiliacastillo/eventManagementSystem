// test/services/__mocks__/http.mock.js
let behavior = {
  handler: null,
  circuit: { state: 'CLOSED', failures: 0, nextAttemptAt: 0, windowMs: 30000 },
};

export function __setHttpBehavior(next) {
  behavior = { ...behavior, ...next };
}

export class HttpClient {
  async request(url, options) {
    if (!behavior.handler) {
      return new Response(JSON.stringify({}), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
    }
    const res = await behavior.handler(url, options);
    if (res && res.throws) {
      const err = new Error(res.throws.message || `HTTP ${res.throws.statusCode || 500}`);
      if (res.throws.statusCode) err.statusCode = res.throws.statusCode;
      throw err;
    }
    const status = res?.status ?? 200;
    const json = res?.json ?? {};
    return new Response(JSON.stringify(json), {
      status,
      headers: { 'content-type': 'application/json' }
    });
  }
  circuitStatus() { return behavior.circuit; }
}
