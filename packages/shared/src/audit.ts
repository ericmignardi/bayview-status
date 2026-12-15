import { z } from 'zod';

/** Every action the audit log records. New phases add to this list. */
export const auditActionSchema = z.enum([
  'auth.sign_in',
  'auth.sign_in_failed',
  'auth.sign_out',
  'user.created',
  'user.enabled',
  'user.disabled',
  'user.password_reset',
]);
export type AuditAction = z.infer<typeof auditActionSchema>;

export const auditEntityTypeSchema = z.enum(['user', 'session']);
export type AuditEntityType = z.infer<typeof auditEntityTypeSchema>;
