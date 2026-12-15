import { z } from 'zod';
import { emailSchema } from './auth.js';
import { roleSchema } from './enums.js';

/** New and reset passwords (US-02: a temporary password of at least 12 characters). */
export const newPasswordSchema = z
  .string()
  .min(12, { message: 'Use at least 12 characters' })
  .max(256, { message: 'Use 256 characters or fewer' });

export const createUserRequestSchema = z.object({
  name: z.string().trim().min(1, { message: 'Enter a name' }).max(100),
  email: emailSchema,
  role: roleSchema,
  /** Temporary password; named `password` so log redaction (`*.password`) covers it. */
  password: newPasswordSchema,
});
export type CreateUserRequest = z.infer<typeof createUserRequestSchema>;

export const resetPasswordRequestSchema = z.object({ password: newPasswordSchema });
export type ResetPasswordRequest = z.infer<typeof resetPasswordRequestSchema>;

export const userIdParamsSchema = z.object({ id: z.uuid({ message: 'Invalid user id' }) });

/** A staff account as admins see it. Never includes the password hash. */
export const userDtoSchema = z.object({
  id: z.uuid(),
  email: z.string(),
  name: z.string(),
  role: roleSchema,
  isActive: z.boolean(),
  createdAt: z.iso.datetime(),
  lastLoginAt: z.iso.datetime().nullable(),
});
export type UserDto = z.infer<typeof userDtoSchema>;

export const userListResponseSchema = z.object({ users: z.array(userDtoSchema) });
export type UserListResponse = z.infer<typeof userListResponseSchema>;

export const userResponseSchema = z.object({ user: userDtoSchema });
export type UserResponse = z.infer<typeof userResponseSchema>;
