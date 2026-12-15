import type { z } from 'zod';
import { isApiError } from './api.js';

export type FieldErrors = Record<string, string[]>;

/** Zod issues → { field: [messages] }, the same shape the API returns for VALIDATION errors. */
export function zodFieldErrors(error: z.ZodError): FieldErrors {
  const fields: FieldErrors = {};
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? '_');
    (fields[key] ??= []).push(issue.message);
  }
  return fields;
}

/** Field errors from a failed API call (VALIDATION or CONFLICT), or none. */
export function apiFieldErrors(err: unknown): FieldErrors {
  return isApiError(err) ? err.fields : {};
}

/** A sentence to show for any failed API call. */
export function errorMessage(err: unknown): string {
  return isApiError(err) ? err.message : "Couldn't reach the server. Try again.";
}
