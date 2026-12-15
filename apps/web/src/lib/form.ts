import { fieldErrorsFromZod } from '@bayview/shared';
import type { z } from 'zod';
import { isApiError } from './api.js';

export type FieldErrors = Record<string, string[]>;

/**
 * Zod issues → { field: [messages] }, the same shape the API returns for VALIDATION errors.
 * Nested fields use dotted keys, e.g. "config.url".
 */
export function zodFieldErrors(error: z.ZodError): FieldErrors {
  return fieldErrorsFromZod(error);
}

/** Field errors from a failed API call (VALIDATION or CONFLICT), or none. */
export function apiFieldErrors(err: unknown): FieldErrors {
  return isApiError(err) ? err.fields : {};
}

/** A sentence to show for any failed API call. */
export function errorMessage(err: unknown): string {
  return isApiError(err) ? err.message : "Couldn't reach the server. Try again.";
}
