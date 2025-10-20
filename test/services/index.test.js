 import { describe, it, expect, beforeEach, vi } from 'vitest';

 vi.mock('../../mock-server/index.js', () => ({ default: vi.fn() }));
vi.mock('@fastify/swagger', () => ({ default: vi.fn(async () => {}) }));
vi.mock('@fastify/swagger-ui', () => ({ default: vi.fn(async () => {}) }));

 vi.mock('../../services/http.js', () => {
  let behavior = {
    handler: null,
    circuit: { state: 'CLOSED', failures: 0, nextAttemptAt: 0, windowMs: 30000 },
  };

  class HttpClient {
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

  function __setHttpBehavior(next) {
    behavior = { ...behavior, ...next };
  }

  return { HttpClient, __setHttpBehavior };
});

describe('API routes', () => {
  beforeEach(() => {
    vi.resetModules();
    process.env.NODE_ENV = 'test';  
  });

  it('GET /health -> 200 { ok: true }', async () => {
    const { fastify } = await import('../../services/index.js');
    const res = await fastify.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: true });
  });

  it('GET /getUsers proxies upstream', async () => {
    const { __setHttpBehavior } = await import('../../services/http.js');
    __setHttpBehavior({
      handler: async (url) => {
        if (url === 'http://event.com/getUsers') {
          return { json: [{ userName: 'user1', id: 1, email: 'a@a.com', events: ['event-1'] }] };
        }
        return { json: {} };
      }
    });
    const { fastify } = await import('../../services/index.js');
    const res = await fastify.inject({ method: 'GET', url: '/getUsers' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual([{ userName: 'user1', id: 1, email: 'a@a.com', events: ['event-1'] }]);
  });

  it('GET /getEvents proxies upstream', async () => {
    const { __setHttpBehavior } = await import('../../services/http.js');
    __setHttpBehavior({
      handler: async (url) => {
        if (url === 'http://event.com/getEvents') {
          return { json: [{ id: 1, name: 'Event 1', userId: 1, details: 'd' }] };
        }
        return { json: {} };
      }
    });
    const { fastify } = await import('../../services/index.js');
    const res = await fastify.inject({ method: 'GET', url: '/getEvents' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual([{ id: 1, name: 'Event 1', userId: 1, details: 'd' }]);
  });

  it('GET /getEventsByUserId/:id fan-out returns events array', async () => {
    const { __setHttpBehavior } = await import('../../services/http.js');
    __setHttpBehavior({
      handler: async (url) => {
        if (url.startsWith('http://event.com/getUserById/')) {
          return { json: { userName: 'user1', id: 1, email: 'x@x', events: ['event-1', 'event-3'] } };
        }
        if (url.startsWith('http://event.com/getEventById/event-1')) {
          return { json: { id: 1, name: 'Event 1', userId: 1, details: 'A' } };
        }
        if (url.startsWith('http://event.com/getEventById/event-3')) {
          return { json: { id: 3, name: 'Event 3', userId: 1, details: 'B' } };
        }
        return { json: {} };
      }
    });
    const { fastify } = await import('../../services/index.js');
    const res = await fastify.inject({ method: 'GET', url: '/getEventsByUserId/1' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual([
      { id: 1, name: 'Event 1', userId: 1, details: 'A' },
      { id: 3, name: 'Event 3', userId: 1, details: 'B' }
    ]);
  });

  it('POST /addEvent -> 201 success', async () => {
    const { __setHttpBehavior } = await import('../../services/http.js');
    __setHttpBehavior({
      handler: async (url, opts) => {
        if (url === 'http://event.com/addEvent' && opts?.method === 'POST') {
          return { json: { success: true }, status: 201 };
        }
        return { json: {} };
      }
    });
    const { fastify } = await import('../../services/index.js');
    const payload = { id: 9, name: 'N', userId: 1, details: 'x' };
    const res = await fastify.inject({ method: 'POST', url: '/addEvent', payload });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toEqual({ success: true });
  });

  it('POST /addEvent -> 502 Upstream failure (non-circuit)', async () => {
    const { __setHttpBehavior } = await import('../../services/http.js');
    __setHttpBehavior({
      handler: async (url, opts) => {
        if (url === 'http://event.com/addEvent' && opts?.method === 'POST') {
          return { throws: { statusCode: 502, message: 'HTTP 502' } };
        }
        return { json: {} };
      },
      circuit: { state: 'CLOSED', failures: 0, nextAttemptAt: 0, windowMs: 30000 }
    });
    const { fastify } = await import('../../services/index.js');
    const payload = { id: 9, name: 'N', userId: 1, details: 'x' };
    const res = await fastify.inject({ method: 'POST', url: '/addEvent', payload });
    expect(res.statusCode).toBe(502);
    expect(res.json()).toMatchObject({
      message: 'Failed to add event',
      reason: 'HTTP 502',
      circuit: { state: 'CLOSED' }
    });
  });

  it('POST /addEvent -> 503 Circuit open', async () => {
    const { __setHttpBehavior } = await import('../../services/http.js');
    __setHttpBehavior({
      handler: async (url, opts) => {
        if (url === 'http://event.com/addEvent' && opts?.method === 'POST') {
          return { throws: { statusCode: 503, message: 'Upstream unavailable (circuit OPEN)' } };
        }
        return { json: {} };
      },
      circuit: { state: 'OPEN', failures: 3, nextAttemptAt: Date.now() + 5000, windowMs: 30000 }
    });
    const { fastify } = await import('../../services/index.js');
    const payload = { id: 9, name: 'N', userId: 1, details: 'x' };
    const res = await fastify.inject({ method: 'POST', url: '/addEvent', payload });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toMatchObject({
      message: 'Failed to add event',
      circuit: { state: 'OPEN' }
    });
  });

  it('POST /addEvent -> 429 rate limit', async () => {
     vi.doMock('../../services/rateLimiter.js', () => ({
      TokenBucket: class {
        tryRemove() { return false; }
      }
    }));

     vi.resetModules();
    process.env.NODE_ENV = 'test';
    vi.mock('../../mock-server/index.js', () => ({ default: vi.fn() }));
    vi.mock('@fastify/swagger', () => ({ default: vi.fn(async () => {}) }));
    vi.mock('@fastify/swagger-ui', () => ({ default: vi.fn(async () => {}) }));
    vi.mock('../../services/http.js', () => {
      let behavior = { handler: null, circuit: { state: 'CLOSED', failures: 0, nextAttemptAt: 0, windowMs: 30000 } };
      class HttpClient {
        async request(url, options) {
          if (!behavior.handler) {
            return new Response(JSON.stringify({}), { status: 200, headers: { 'content-type': 'application/json' } });
          }
          const res = await behavior.handler(url, options);
          if (res && res.throws) {
            const err = new Error(res.throws.message || `HTTP ${res.throws.statusCode || 500}`);
            if (res.throws.statusCode) err.statusCode = res.throws.statusCode;
            throw err;
          }
          const status = res?.status ?? 200;
          const json = res?.json ?? {};
          return new Response(JSON.stringify(json), { status, headers: { 'content-type': 'application/json' } });
        }
        circuitStatus() { return behavior.circuit; }
      }
      function __setHttpBehavior(next) { behavior = { ...behavior, ...next }; }
      return { HttpClient, __setHttpBehavior };
    });

    const { fastify } = await import('../../services/index.js');
    const payload = { id: 9, name: 'N', userId: 1, details: 'x' };
    const res = await fastify.inject({ method: 'POST', url: '/addEvent', payload });
    expect(res.statusCode).toBe(429);
    expect(res.json()).toMatchObject({
      message: expect.stringContaining('Rate limit')
    });
  });

  it('GET /_internal/circuit -> returns circuit status', async () => {
    const { __setHttpBehavior } = await import('../../services/http.js');
    __setHttpBehavior({
      circuit: { state: 'HALF_OPEN', failures: 2, nextAttemptAt: 111, windowMs: 30000 }
    });
    const { fastify } = await import('../../services/index.js');
    const res = await fastify.inject({ method: 'GET', url: '/_internal/circuit' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      circuit: { state: 'HALF_OPEN', failures: 2, nextAttemptAt: 111, windowMs: 30000 }
    });
  });
});
