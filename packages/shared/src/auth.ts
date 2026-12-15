import { z } from 'zod';
import { roleSchema } from './enums.js';

/** Emails are compared case-insensitively, so they're trimmed and lower-cased everywhere. */
export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email({ message: 'Enter a valid email address' }).max(254));

export const signInRequestSchema = z.object({
  email: emailSchema,
  // No length rule here: the sign-in form must not hint at password rules.
  // The upper bound only stops someone sending a 10 MB "password" to argon2.
  password: z.string().min(1, { message: 'Enter your password' }).max(1024),
});
export type SignInRequest = z.infer<typeof signInRequestSchema>;

/** The signed-in user as the browser sees it (no hash, no session id). */
export const sessionUserSchema = z.object({
  id: z.uuid(),
  email: z.string(),
  name: z.string(),
  role: roleSchema,
});
export type SessionUser = z.infer<typeof sessionUserSchema>;

export const meResponseSchema = z.object({ user: sessionUserSchema });
export type MeResponse = z.infer<typeof meResponseSchema>;

/** Shown for a wrong email, wrong password or disabled account alike (US-01). */
export const INVALID_CREDENTIALS_MESSAGE = 'Email or password is incorrect';
export const SIGN_IN_RATE_LIMIT_MESSAGE =
  'Too many sign-in attempts. Wait about a minute, then try again.';
