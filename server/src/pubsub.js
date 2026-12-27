import { EventEmitter } from 'node:events';
import Redis from 'ioredis';

export class PubSubBus {
  constructor(redisUrl = process.env.REDIS_URL) {
    this.redisUrl = redisUrl;
    this.emitter = new EventEmitter();
    this.emitter.setMaxListeners(0);
    this.pub = null;
    this.sub = null;
    this.mode = 'memory';

    if (redisUrl) {
      this.mode = 'redis';
      this.pub = new Redis(redisUrl, { lazyConnect: true, maxRetriesPerRequest: 2 });
      this.sub = new Redis(redisUrl, { lazyConnect: true, maxRetriesPerRequest: 2 });

      this.sub.on('pmessage', (_pattern, channel, message) => {
        try {
          const matchId = channel.replace('krikbuzz:match:', '');
          const event = JSON.parse(message);
          this.emitter.emit(matchId, event);
        } catch {
          // ignore malformed messages
        }
      });
    }
  }

  async connect() {
    if (this.mode === 'redis') {
      await Promise.all([this.pub.connect(), this.sub.connect()]);
      await this.sub.psubscribe('krikbuzz:match:*');
    }
  }

  async publish(matchId, event) {
    if (this.mode === 'redis' && this.pub?.status === 'ready') {
      await this.pub.publish(`krikbuzz:match:${matchId}`, JSON.stringify(event));
    } else {
      this.emitter.emit(matchId, event);
    }
  }

  subscribe(matchId, handler) {
    this.emitter.on(matchId, handler);
    return () => {
      this.emitter.off(matchId, handler);
    };
  }

  async close() {
    if (this.pub) await this.pub.quit().catch(() => {});
    if (this.sub) await this.sub.quit().catch(() => {});
  }
}
