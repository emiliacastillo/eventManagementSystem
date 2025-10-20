
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { CircuitBreaker } from '../../services/circuitBreaker.js';

describe('CircuitBreaker', () => {
  const BASE_TIME = 1_000_000;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(BASE_TIME));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('opens after failureThreshold within window and sets nextAttemptAt with backoff', () => {
    const cb = new CircuitBreaker({
      failureThreshold: 3,
      windowMs: 30_000,
      baseBackoffMs: 100,
      maxBackoffMs: 10_000
    });

    // 3 fails
    cb.evaluate({ success: false });
    cb.evaluate({ success: false });
    cb.evaluate({ success: false });

    expect(cb.state).toBe('OPEN');
    const status = cb.status();
    // backoff: n=failures=3 => base*2^(n-1) = 100 * 4 = 400
    expect(status.nextAttemptAt).toBe(BASE_TIME + 400);

    // before of nextAttemptAt, it not allow request
    vi.setSystemTime(new Date(BASE_TIME + 399));
    expect(cb.canRequest()).toBe(false);
    expect(cb.state).toBe('OPEN');

    // In the nextAttemptAt allow a test (HALF_OPEN)
    vi.setSystemTime(new Date(BASE_TIME + 400));
    expect(cb.canRequest()).toBe(true);
    expect(cb.state).toBe('HALF_OPEN');
  });

  it('closes after a successful probe in HALF_OPEN', () => {
    const cb = new CircuitBreaker({
      failureThreshold: 1,
      windowMs: 30_000,
      baseBackoffMs: 100,
      maxBackoffMs: 10_000
    });

    // forced OPEN
    cb.evaluate({ success: false });
    const openStatus = cb.status();
    expect(cb.state).toBe('OPEN');
    expect(openStatus.nextAttemptAt).toBeGreaterThan(BASE_TIME);

    // Advance to allow HALF_OPEN
    vi.setSystemTime(new Date(openStatus.nextAttemptAt));
    expect(cb.canRequest()).toBe(true);
    expect(cb.state).toBe('HALF_OPEN');

    // Success in HALF_OPEN => CLOSED and clears errors
    cb.evaluate({ success: true });
    expect(cb.state).toBe('CLOSED');
    const closed = cb.status();
    expect(closed.failures).toBe(0);
    expect(closed.nextAttemptAt).toBe(0);
  });

  it('in HALF_OPEN, a failure re-opens and schedules new backoff', () => {
    const cb = new CircuitBreaker({
      failureThreshold: 2,        // exige 2 fallos en ventana para abrir
      windowMs: 10_000,
      baseBackoffMs: 200,
      maxBackoffMs: 1_000
    });

    // 2 fails -> OPEN
    cb.evaluate({ success: false });
    cb.evaluate({ success: false });
    expect(cb.state).toBe('OPEN');
    const firstOpen = cb.status();

    vi.setSystemTime(new Date(firstOpen.nextAttemptAt));
    expect(cb.canRequest()).toBe(true);
    expect(cb.state).toBe('HALF_OPEN');

    // Fail -> return to OPEN with new backoff
    cb.evaluate({ success: false });
    expect(cb.state).toBe('OPEN');
    const secondOpen = cb.status();
    expect(secondOpen.nextAttemptAt).toBeGreaterThan(firstOpen.nextAttemptAt);
  });

  it('respects maxBackoffMs cap', () => {
    const cb = new CircuitBreaker({
      failureThreshold: 1,
      windowMs: 60_000,
      baseBackoffMs: 10_000,
      maxBackoffMs: 15_000
    });

    //We are accumulating errors to increase the backoff
    cb.evaluate({ success: false }); // OPEN, backoff base 10_000
    const s1 = cb.status();
    expect(s1.nextAttemptAt).toBe(BASE_TIME + 10_000);

    // Enough errors to cause the calculation to exceed the limit
    vi.setSystemTime(new Date(s1.nextAttemptAt));
    expect(cb.canRequest()).toBe(true); // HALF_OPEN
    cb.evaluate({ success: false });    // return to OPEN, should be 15_000
    const s2 = cb.status();
    // We can't know the exact n here without internal inspection,
// but we do know that the increment must not exceed maxBackoffMs
    expect(s2.nextAttemptAt - s1.nextAttemptAt).toBeLessThanOrEqual(15_000);
  });

  it('prunes old failures outside the rolling window', () => {
    const cb = new CircuitBreaker({
      failureThreshold: 3,
      windowMs: 1_000, // 1s
      baseBackoffMs: 100,
      maxBackoffMs: 10_000
    });

    // t = BASE_TIME - 1500ms (out of range)
    vi.setSystemTime(new Date(BASE_TIME - 1500));
    cb.evaluate({ success: false });

    // t = BASE_TIME - 900ms (in range)
    vi.setSystemTime(new Date(BASE_TIME - 900));
    cb.evaluate({ success: false });

    // t = BASE_TIME (in range)
    vi.setSystemTime(new Date(BASE_TIME));
    cb.evaluate({ success: false });

    //Fails outside the window must be pruned, so only 2 count
    const st = cb.status();
    expect(st.failures).toBe(2);
    // threshold=3 not open yet  (because the old one was pruned)
    expect(cb.state).toBe('CLOSED');
  });

  it('canRequest behavior: CLOSED -> true; OPEN before nextAttemptAt -> false', () => {
    const cb = new CircuitBreaker({
      failureThreshold: 1,
      windowMs: 30_000,
      baseBackoffMs: 500,
      maxBackoffMs: 1_000
    });

    expect(cb.canRequest()).toBe(true); // CLOSED -> true

    cb.evaluate({ success: false });    // open
    expect(cb.state).toBe('OPEN');
    const open = cb.status();

    // before nextAttemptAt => false
    vi.setSystemTime(new Date(open.nextAttemptAt - 1));
    expect(cb.canRequest()).toBe(false);

    //  nextAttemptAt => true and HALF_OPEN
    vi.setSystemTime(new Date(open.nextAttemptAt));
    expect(cb.canRequest()).toBe(true);
    expect(cb.state).toBe('HALF_OPEN');
  });

  it('status() reflects current state fields', () => {
    const cb = new CircuitBreaker({
      failureThreshold: 2,
      windowMs: 5_000,
      baseBackoffMs: 250,
      maxBackoffMs: 2_000
    });

    // 1 fail (not open)
    cb.evaluate({ success: false });
    let s = cb.status();
    expect(s.state).toBe('CLOSED');
    expect(s.failures).toBe(1);
    expect(s.windowMs).toBe(5_000);
    expect(typeof s.nextAttemptAt).toBe('number');

    // 2 fails open
    cb.evaluate({ success: false });
    s = cb.status();
    expect(s.state).toBe('OPEN');
    expect(s.failures).toBeGreaterThanOrEqual(2);
    expect(s.nextAttemptAt).toBeGreaterThan(BASE_TIME);
  });
});
