import {
  SIGN_IN_RATE_LIMIT_MESSAGE,
  fieldErrorsFromZod,
  type ApiErrorBody,
  type ApiErrorCode,
} from '@bayview/shared';
import { IncidentRuleError } from '@bayview/core';
import { IncidentNotFoundError } from '@bayview/db';
import type { FastifyInstance } from 'fastify';
import fp from 'fastify-plugin';
import { ZodError } from 'zod';

/** Throw this from a route for an expected failure; the handler turns it into JSON. */
export class ApiError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: ApiErrorCode,
    message: string,
    readonly fields?: Record<string, string[]>,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export const notFound = (what = 'Not found') => new ApiError(404, 'NOT_FOUND', what);
export const forbidden = () =>
  new ApiError(403, 'FORBIDDEN', "You don't have permission to do that.");
export const unauthenticated = () => new ApiError(401, 'UNAUTHENTICATED', 'Sign in to continue.');

function body(code: ApiErrorCode, message: string, fields?: Record<string, string[]>) {
  return { error: { code, message, ...(fields ? { fields } : {}) } } satisfies ApiErrorBody;
}

/**
 * One error shape for the whole API (`apiErrorSchema`). Internal details (stack
 * traces, SQL, driver messages) are logged, never sent to the browser.
 */
export const errorsPlugin = fp((app: FastifyInstance) => {
  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ApiError) {
      return reply.status(error.statusCode).send(body(error.code, error.message, error.fields));
    }
    // Incident rules (packages/core) and the incident service (packages/db) throw these.
    if (error instanceof IncidentRuleError) {
      const status = error.code === 'CONFLICT' ? 409 : 400;
      return reply.status(status).send(body(error.code, error.message));
    }
    if (error instanceof IncidentNotFoundError) {
      return reply.status(404).send(body('NOT_FOUND', error.message));
    }
    if (error instanceof ZodError) {
      const fields = fieldErrorsFromZod(error);
      return reply.status(400).send(body('VALIDATION', 'Some fields need attention.', fields));
    }
    const statusCode =
      typeof error === 'object' && error !== null && 'statusCode' in error
        ? Number(error.statusCode)
        : 500;
    if (statusCode === 429) {
      return reply.status(429).send(body('RATE_LIMITED', SIGN_IN_RATE_LIMIT_MESSAGE));
    }
    if (statusCode >= 400 && statusCode < 500) {
      // Fastify's own client errors (malformed JSON, wrong content type, body too large).
      return reply.status(statusCode).send(body('BAD_REQUEST', 'The request was not valid.'));
    }
    request.log.error({ err: error }, 'unhandled error');
    return reply.status(500).send(body('INTERNAL', 'Something went wrong on our side.'));
  });

  app.setNotFoundHandler((_request, reply) => {
    void reply.status(404).send(body('NOT_FOUND', 'Not found'));
  });
});
