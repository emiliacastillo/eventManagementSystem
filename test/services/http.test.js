import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../../services/cache.js', () => {
  class LRUCache {
    constructor() { this.store = new Map(); }
    get(key) { return this.store.get(key); }
    set(key, val) { this.store.set(key, val); }
  }
  return { LRUCache };
});

describe('HttpClient', () => {
  const realFetch = global.fetch;
  let HttpClient;

  beforeEach(async () => {
    vi.resetModules();
    // load module after mock Cache
    ({ HttpClient } = await import('../../services/http.js'));
  });

  afterEach(() => {
    global.fetch = realFetch;
    vi.useRealTimers();
  });

  it('returns cached GET on second call (no extra fetch)', async () => {
    let calls = 0;
    global.fetch = vi.fn(async (url, options) => {
      calls++;
      return new Response(JSON.stringify({ ok: true, n: calls }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
    });

    const http = new HttpClient({ cacheTtlMs: 10_000 });

    // 1rst call : fetch and cache
    const r1 = await http.request('http://x/foo');
    const j1 = await r1.json();
    expect(j1).toEqual({ ok: true, n: 1 });

    // 2nd call: HIT cache -> should not call fetch again 
    const r2 = await http.request('http://x/foo');
    const j2 = await r2.json();
    expect(j2).toEqual({ ok: true, n: 1 });
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it('expires cache after TTL (MISS then refetch)', async () => {
    vi.useFakeTimers();
    let calls = 0;
    global.fetch = vi.fn(async () => {
      calls++;
      return new Response(JSON.stringify({ ok: true, n: calls }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
    });

    const http = new HttpClient({ cacheTtlMs: 5 }); // 5 ms

    const r1 = await http.request('http://x/ttl');
    expect((await r1.json()).n).toBe(1);

   
    const r2 = await http.request('http://x/ttl');
    expect((await r2.json()).n).toBe(1);

    // Advance the clock beyond TTL
    vi.advanceTimersByTime(6);

    // it should call fetch 
    const r3 = await http.request('http://x/ttl');
    expect((await r3.json()).n).toBe(2);

    expect(global.fetch).toHaveBeenCalledTimes(2);
  });

  it('retries with exponential backoff and eventually succeeds', async () => {
    const seq = [
      () => { const e = new Error('HTTP 500'); e.status = 500; throw e; },
      () => { const e = new Error('HTTP 500'); e.status = 500; throw e; },
      () => new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } })
    ];
    let i = 0;
    global.fetch = vi.fn(async () => seq[i++]());

    const http = new HttpClient({});
    const r = await http.request('http://x/retry', {}, { retries: 3, baseDelayMs: 1, maxDelayMs: 4 });
    const j = await r.json();
    expect(j).toEqual({ ok: true });
    expect(global.fetch).toHaveBeenCalledTimes(3);
  });

  it('throws 503 when circuit is OPEN (canRequest=false), no fetch made', async () => {
    const breaker = {
      canRequest: vi.fn(() => false),
      status: vi.fn(() => ({ state: 'OPEN', failures: 3, nextAttemptAt: 123, windowMs: 30000 }))
    };
    global.fetch = vi.fn(); 

    const http = new HttpClient({ breaker });
    await expect(http.request('http://x/cb')).rejects.toMatchObject({ statusCode: 503 });

    expect(breaker.canRequest).toHaveBeenCalled();
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('evaluates breaker success on 2xx and failure on errors', async () => {
    const evaluate = vi.fn();
    const breaker = {
      canRequest: vi.fn(() => true),
      status: vi.fn(() => ({ state: 'CLOSED', failures: 0, nextAttemptAt: 0, windowMs: 30000 })),
      evaluate
    };

    // 1) success
    global.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } })
    );
    const http = new HttpClient({ breaker });
    await http.request('http://x/ok');
    expect(evaluate).toHaveBeenLastCalledWith({ success: true });

    // 2) error (no ok)
    global.fetch = vi.fn(async () => new Response('nope', { status: 500 }));
    await expect(http.request('http://x/fail')).rejects.toBeTruthy();
    expect(evaluate).toHaveBeenLastCalledWith({ success: false });
  });

  it('stores cloned json into cache after GET success', async () => {
    global.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ foo: 'bar' }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      })
    );

    const http = new HttpClient({ cacheTtlMs: 10_000 });

    // 1rst call: set value cache 
    await http.request('http://x/cache-me');

    // Hack: make sure the second call is served-from-cache
    global.fetch.mockClear();

    const r2 = await http.request('http://x/cache-me');
    const j2 = await r2.json();
    expect(j2).toEqual({ foo: 'bar' });
    expect(global.fetch).not.toHaveBeenCalled();
  });
});
