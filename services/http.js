
import { CircuitBreaker } from './circuitBreaker.js';

const defaultRetry = { retries: 3, baseDelayMs: 300, maxDelayMs: 1500 };

import { LRUCache } from './cache.js';

export class HttpClient {
  constructor({ breaker, cacheTtlMs = 10_000 } = {}) {
    this.breaker = breaker || new CircuitBreaker();
    this.cache = new LRUCache(500);
    this.cacheTtlMs = cacheTtlMs;
  
  }
  async _sleep(ms) { return new Promise(res => setTimeout(res, ms)); }
  async _retryFetch(url, options = {}, { retries, baseDelayMs, maxDelayMs } = defaultRetry) {
    let attempt = 0, lastErr;
    while (attempt <= retries) {
      try {
        const resp = await fetch(url, options);
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        return resp;
      } catch (err) {
        lastErr = err;
        if (attempt === retries) break;
        const backoff = Math.min(baseDelayMs * Math.pow(2, attempt), maxDelayMs);
        await this._sleep(backoff);
        attempt++;
      }
    }
    throw lastErr;
  }
  async request(url, options = {}, retryCfg = defaultRetry) {
    const method = (options.method || 'GET').toUpperCase();
    const cacheKey = method === 'GET' ? url : null;
    if (cacheKey) {
      const cached = this.cache.get(cacheKey);
      if (cached && (Date.now() - cached.ts) < this.cacheTtlMs) {
        return new Response(JSON.stringify(cached.data), { status: 200, headers: { 'content-type': 'application/json' } });
      }
    }
    if (!this.breaker.canRequest()) {
      const status = this.breaker.status();
      const err = new Error('Upstream unavailable (circuit OPEN)');
      err.circuit = status;
      err.statusCode = 503;
      throw err;
    }
    const controller = new AbortController();
    const timeoutMs = options.timeoutMs || 5000;
    const id = setTimeout(() => controller.abort(new Error('Request timeout')), timeoutMs);
    try {
      const resp = await this._retryFetch(url, { ...options, signal: controller.signal }, retryCfg);
      this.breaker.evaluate({ success: true });
      if (cacheKey) {
        try { 
          const cloned = await resp.clone().json(); 
          this.cache.set(cacheKey, { ts: Date.now(), data: cloned }); 
        } 
          catch {}
      }
      return resp;
    } catch (err) {
      this.breaker.evaluate({ success: false });
      err.statusCode = err.statusCode || 502;
      throw err;
    } finally {
      clearTimeout(id);
    }
  }
  circuitStatus() { return this.breaker.status(); }
}
