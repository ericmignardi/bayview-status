import { CSRF_HEADER, CSRF_HEADER_VALUE } from '@bayview/shared';
import type { FastifyInstance } from 'fastify';
import fp from 'fastify-plugin';
import { ApiError } from './errors.js';

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Rejects state-changing API requests that lack `X-Requested-With: bayview-status`.
 * Runs before authentication, so a forged request is refused even with a valid cookie.
 * Sign-in is included too, which stops "login CSRF" (signing a victim in as the attacker).
 */
export const csrfPlugin = fp((app: FastifyInstance) => {
  app.addHook('onRequest', (request, _reply, done) => {
    const guarded = MUTATING_METHODS.has(request.method) && request.url.startsWith('/api/');
    if (guarded && request.headers[CSRF_HEADER] !== CSRF_HEADER_VALUE) {
      return done(new ApiError(403, 'CSRF', 'Missing or invalid request header.'));
    }
    done();
  });
});
