
export class TokenBucket {
  constructor({ capacity = 20, refillRatePerSec = 5 } = {}) {
    this.capacity = capacity; 
    this.tokens = capacity;
    this.refillRatePerSec = refillRatePerSec; 
    this.lastRefill = Date.now();
  }
  _refill() { 
    const now = Date.now(); 
    const elapsed = (now - this.lastRefill)/1000; 
    const refill = elapsed * this.refillRatePerSec; 
    if (refill > 0) { 
      this.tokens = Math.min(this.capacity, this.tokens + refill);
      this.lastRefill = now; 
    } 
  }
  tryRemove(tokens = 1) { 
    this._refill(); 
    if (this.tokens >= tokens) { 
      this.tokens -= tokens; 
      return true; 
    } 
    return false; 
  }
  status() { 
    this._refill(); 
    return { capacity: this.capacity, tokens: this.tokens, refillRatePerSec: this.refillRatePerSec }; 
  }
}
