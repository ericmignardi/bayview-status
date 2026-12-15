import { EVENTS_CHANNEL, workerEventSchema, type WorkerEvent } from '@bayview/shared';
import type { FastifyBaseLogger } from 'fastify';
import pg from 'pg';

/**
 * What subscribers receive: a worker/API event, or `resync` after the listener had to
 * reconnect (events sent while it was disconnected are lost, so browsers refetch everything).
 */
export type HubMessage = WorkerEvent | { type: 'resync' };
export type Subscriber = (message: HubMessage) => void;

export interface EventHubOptions {
  connectionString: string;
  log: FastifyBaseLogger;
  /** Reconnect delay starts here and doubles up to maxRetryMs. */
  minRetryMs?: number;
  maxRetryMs?: number;
}

/**
 * One dedicated Postgres connection that LISTENs on the events channel and fans each
 * event out to every subscriber (one per open SSE connection). Prisma can't LISTEN, so
 * this uses a plain `pg` client. If the connection drops (database restart, network), it
 * reconnects with backoff and tells subscribers to resync (PRD §8 reliability).
 */
export class EventHub {
  private client: pg.Client | null = null;
  private readonly subscribers = new Set<Subscriber>();
  private stopped = false;
  private retryMs: number;
  private retryTimer: NodeJS.Timeout | undefined;
  private hasConnectedBefore = false;
  private readonly minRetryMs: number;
  private readonly maxRetryMs: number;

  constructor(private readonly opts: EventHubOptions) {
    this.minRetryMs = opts.minRetryMs ?? 1000;
    this.maxRetryMs = opts.maxRetryMs ?? 30_000;
    this.retryMs = this.minRetryMs;
  }

  get subscriberCount(): number {
    return this.subscribers.size;
  }

  get connected(): boolean {
    return this.client !== null;
  }

  /** Connects and starts listening. Resolves once listening, or after the first failure. */
  async start(): Promise<void> {
    this.stopped = false;
    await this.connect();
  }

  subscribe(fn: Subscriber): () => void {
    this.subscribers.add(fn);
    return () => this.subscribers.delete(fn);
  }

  async stop(): Promise<void> {
    this.stopped = true;
    clearTimeout(this.retryTimer);
    const client = this.client;
    this.client = null;
    this.subscribers.clear();
    await client?.end().catch(() => undefined);
  }

  private async connect(): Promise<void> {
    const client = new pg.Client({ connectionString: this.opts.connectionString });
    // Without an 'error' listener, a dropped connection would crash the process.
    client.on('error', (err) => this.lost(client, err));
    client.on('end', () => this.lost(client));
    client.on('notification', (msg) => {
      if (msg.channel === EVENTS_CHANNEL) this.handle(msg.payload);
    });
    try {
      await client.connect();
      await client.query(`LISTEN ${EVENTS_CHANNEL}`);
    } catch (err) {
      client.removeAllListeners();
      await client.end().catch(() => undefined);
      this.opts.log.warn({ err }, 'event listener could not connect; retrying');
      this.scheduleReconnect();
      return;
    }
    if (this.stopped) {
      await client.end().catch(() => undefined);
      return;
    }
    this.client = client;
    this.retryMs = this.minRetryMs;
    if (this.hasConnectedBefore) {
      this.opts.log.info('event listener reconnected');
      this.broadcast({ type: 'resync' });
    }
    this.hasConnectedBefore = true;
  }

  private lost(client: pg.Client, err?: Error): void {
    if (this.client !== client) return; // already handled, or not the live client
    this.client = null;
    client.removeAllListeners();
    client.on('error', () => undefined);
    void client.end().catch(() => undefined);
    if (this.stopped) return;
    this.opts.log.warn({ err }, 'event listener lost its connection; reconnecting');
    this.scheduleReconnect();
  }

  private scheduleReconnect(): void {
    if (this.stopped) return;
    const delay = this.retryMs;
    this.retryMs = Math.min(this.retryMs * 2, this.maxRetryMs);
    this.retryTimer = setTimeout(() => void this.connect(), delay);
  }

  private handle(payload: string | undefined): void {
    let parsed: unknown;
    try {
      parsed = JSON.parse(payload ?? '');
    } catch {
      parsed = undefined;
    }
    const result = workerEventSchema.safeParse(parsed);
    if (!result.success) {
      this.opts.log.debug('ignored an event that does not match the schema');
      return;
    }
    this.broadcast(result.data);
  }

  private broadcast(message: HubMessage): void {
    for (const fn of this.subscribers) {
      try {
        fn(message);
      } catch (err) {
        this.opts.log.warn({ err }, 'event subscriber failed');
      }
    }
  }
}
