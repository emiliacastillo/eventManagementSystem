
// Simple circuit breaker with rolling window failure tracking and half-open probing.
export class CircuitBreaker {
  constructor({ failureThreshold = 3, windowMs = 30_000, baseBackoffMs = 1000, maxBackoffMs = 10_000 } = {}) {
    this.failureThreshold = failureThreshold;
    this.windowMs = windowMs;
    this.baseBackoffMs = baseBackoffMs;
    this.maxBackoffMs = maxBackoffMs;
    this.failures = [];
    this.state = 'CLOSED';
    this.nextAttemptAt = 0;
  }
  _now() { return Date.now(); }
  _prune() { 
    const cutoff = this._now() - this.windowMs; 
    this.failures = this.failures.filter(ts => ts >= cutoff); 
  }
  _backoffDelay() { 
    const n = Math.min(this.failures.length, 10); 
    return Math.min(this.baseBackoffMs * Math.pow(2, n - 1), this.maxBackoffMs);
  }
  recordSuccess() { 
    this.failures = []; 
    this.state = 'CLOSED'; 
    this.nextAttemptAt = 0; 
  }
  recordFailure() { 
    this.failures.push(this._now()); 
    this._prune(); 
    if (this.failures.length >= this.failureThreshold) { 
      this.state = 'OPEN'; 
      this.nextAttemptAt = this._now() + this._backoffDelay(); 
    } 
  }
  canRequest() { 
    if (this.state === 'CLOSED') 
      return true; 
    if (this.state === 'OPEN') { 
      if (this._now() >= this.nextAttemptAt) { 
        this.state = 'HALF_OPEN';
        return true; 
      } 
        return false; 
      } 
      if (this.state === 'HALF_OPEN') 
        return true; 
      return true; 
    }
  evaluate({ success }) { 
    if (success) { 
      this.recordSuccess(); 
    } else { 
      if (this.state === 'HALF_OPEN') { 
        this.recordFailure(); 
        this.state = 'OPEN'; 
        this.nextAttemptAt = this._now() + this._backoffDelay(); 
      } else { 
        this.recordFailure(); 
      } 
    } 
  }
  status() { 
    return { 
      state: this.state, failures: this.failures.length, nextAttemptAt: this.nextAttemptAt, windowMs: this.windowMs 
    }; 
  }
}
