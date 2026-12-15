import type { OutgoingHttpHeaders, ServerResponse } from 'node:http';
import type { FastifyInstance } from 'fastify';
import type { EventHub, HubMessage } from '../../lib/events.js';
import { requireAuth } from '../../plugins/auth.js';

/** Comment line sent every 25 s so proxies and browsers don't close an idle stream. */
export const SSE_KEEPALIVE_MS = 25_000;
/** How long the browser waits before reconnecting (EventSource does this by itself). */
export const SSE_RETRY_MS = 3000;

function frame(message: HubMessage): string {
  // `event:` lets the browser listen per type; `data:` is one line of JSON.
  return `event: ${message.type}\ndata: ${JSON.stringify(message)}\n\n`;
}

/**
 * GET /api/events (PLAN Phase 3): Server-Sent Events for signed-in staff. Each connection
 * subscribes to the hub; the browser refetches whatever the event's ids point at.
 * The stream holds no data the staff API doesn't already return (ids and statuses only).
 */
export function eventRoutes(
  app: FastifyInstance,
  opts: { hub: EventHub; keepAliveMs?: number },
): void {
  const { hub } = opts;
  const keepAliveMs = opts.keepAliveMs ?? SSE_KEEPALIVE_MS;
  const open = new Set<ServerResponse>();

  // Open streams never end on their own, so end them before the server closes.
  app.addHook('preClose', (done) => {
    for (const res of open) res.end();
    open.clear();
    done();
  });

  app.get('/api/events', { preHandler: requireAuth }, (request, reply) => {
    // Take over the raw response: Fastify would otherwise wait for a body to send.
    reply.hijack();
    const res = reply.raw;
    // Keep the security headers helmet already set on the reply.
    const inherited = Object.entries(reply.getHeaders()).filter(([, v]) => v !== undefined);
    res.writeHead(200, {
      ...(Object.fromEntries(inherited) as OutgoingHttpHeaders),
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      // Tells reverse proxies (nginx) not to buffer the stream.
      'x-accel-buffering': 'no',
    });
    res.write(`retry: ${SSE_RETRY_MS}\n: connected\n\n`);
    open.add(res);

    const unsubscribe = hub.subscribe((message) => res.write(frame(message)));
    const keepAlive = setInterval(() => res.write(': ping\n\n'), keepAliveMs);

    request.raw.on('close', () => {
      clearInterval(keepAlive);
      unsubscribe();
      open.delete(res);
    });
  });
}
