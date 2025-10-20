
/*export class LRUCache {
  constructor(limit = 500) { this.limit = limit; this.map = new Map(); }
  get(key) {
    if (!this.map.has(key))
      return;
    const v = this.map.get(key);
    this.map.delete(key);
    this.map.set(key, v);
    return v;
  }
  set(key, v) {
    if (this.map.has(key)) 
      this.map.delete(key); 
    this.map.set(key, v); 
    if (this.map.size > this.limit) { 
      const k = this.map.keys().next().value; 
      this.map.delete(k); 
    }
  }
  has(key) { 
    return this.map.has(key); 
  }
  clear() { 
    this.map.clear(); 
  }
}
*/
import { getRedisClient } from "./redisClient.js";

export class LRUCache {
  constructor(limit = 500) {
    this.limit = limit;
   }

  async get(key) {
    const redis = await getRedisClient().catch(() => null);
    if (redis) {
      const val = await redis.get(key);
      if (val) return JSON.parse(val);
    }
    return undefined;
  }

  async set(key, val, ttlSec = 10) {
    const redis = await getRedisClient().catch(() => null);
    if (redis) {
      await redis.set(key, ttlSec, JSON.stringify(val));
      return;
    }    
  }
}
