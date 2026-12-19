import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import IORedis from 'ioredis';

/** Small read-through cache on Redis (falls back to in-process memory when Redis is unavailable). */
@Injectable()
export class CacheService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(CacheService.name);
  private redis?: IORedis;
  private mem = new Map<string, { exp: number; v: string }>();
  constructor(private readonly config: ConfigService) {}

  async onModuleInit() {
    const url = this.config.get<string>('REDIS_URL');
    if (!url || this.config.get('NODE_ENV') === 'test') return;
    try { this.redis = new IORedis(url, { lazyConnect: true, maxRetriesPerRequest: 1 }); await this.redis.connect(); }
    catch (e) { this.log.warn(`Redis cache unavailable: ${(e as Error).message}`); this.redis = undefined; }
  }
  onModuleDestroy() { this.redis?.disconnect(); }

  async wrap<T>(key: string, ttlSec: number, fn: () => Promise<T>): Promise<T> {
    const hit = this.redis ? await this.redis.get(key).catch(() => null) : (this.mem.get(key)?.exp ?? 0) > Date.now() ? this.mem.get(key)!.v : null;
    if (hit) return JSON.parse(hit);
    const v = await fn();
    const s = JSON.stringify(v);
    if (this.redis) await this.redis.set(key, s, 'EX', ttlSec).catch(() => undefined);
    else this.mem.set(key, { exp: Date.now() + ttlSec * 1000, v: s });
    return v;
  }
  async del(prefix: string) {
    if (this.redis) { const keys = await this.redis.keys(`${prefix}*`); if (keys.length) await this.redis.del(...keys); }
    for (const k of this.mem.keys()) if (k.startsWith(prefix)) this.mem.delete(k);
  }
}
