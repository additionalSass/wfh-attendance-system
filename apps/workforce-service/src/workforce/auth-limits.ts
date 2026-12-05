import { HttpException, HttpStatus, Injectable } from '@nestjs/common';

const windowMs = 15 * 60 * 1000;
const maxKeys = 10_000;

interface Bucket {
  remaining: number;
  expiresAt: number;
}

@Injectable()
export class AuthLimits {
  private readonly buckets = new Map<string, Bucket>();
  private sweepAt = 0;

  check(action: 'login' | 'request' | 'reset', source: string, email?: string) {
    const now = Date.now();
    if (now >= this.sweepAt) {
      for (const [key, bucket] of this.buckets) {
        if (bucket.expiresAt <= now) this.buckets.delete(key);
      }
      this.sweepAt = now + 60_000;
    }

    const limits = [
      { key: `${action}:global`, limit: 300, duration: 60_000 },
      { key: `${action}:source:${source}`, limit: 120, duration: windowMs },
    ];
    if (email)
      limits.push({
        key: `${action}:email:${email}`,
        limit: action === 'login' ? 12 : 3,
        duration: windowMs,
      });

    const updates = limits.map(({ key, limit, duration }) => {
      const bucket = this.buckets.get(key);
      const current =
        bucket && bucket.expiresAt > now
          ? bucket
          : { remaining: limit, expiresAt: now + duration };
      if (current.remaining <= 0 || (!bucket && this.buckets.size >= maxKeys)) {
        throw new HttpException(
          'Too many authentication requests',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      return {
        key,
        remaining: current.remaining - 1,
        expiresAt: current.expiresAt,
      };
    });
    for (const { key, remaining, expiresAt } of updates) {
      this.buckets.set(key, { remaining, expiresAt });
    }
  }
}
