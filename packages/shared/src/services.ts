import { z } from 'zod';

// Service groups and services (US-18). Staff see services on the status page; IT hangs
// monitors under them. Groups are the headings ("Office Systems", "Remote Access").

const nameSchema = z
  .string()
  .trim()
  .min(1, { message: 'Enter a name' })
  .max(80, { message: 'Use 80 characters or fewer' });

export const serviceGroupRequestSchema = z.object({ name: nameSchema });
export type ServiceGroupRequest = z.infer<typeof serviceGroupRequestSchema>;

export const serviceRequestSchema = z.object({
  groupId: z.uuid({ message: 'Choose a group' }),
  name: nameSchema,
  /** Plain language for staff, e.g. "Signing in to Windows and email". */
  description: z.string().trim().max(500, { message: 'Use 500 characters or fewer' }).default(''),
  /** Non-public services never appear on the status page. */
  isPublic: z.boolean().default(true),
});
export type ServiceRequest = z.input<typeof serviceRequestSchema>;

/** The full new order of a list: every id exactly once. */
export const reorderRequestSchema = z.object({
  ids: z
    .array(z.uuid())
    .min(1)
    .max(500)
    .refine((ids) => new Set(ids).size === ids.length, { message: 'Ids must be unique' }),
});
export type ReorderRequest = z.infer<typeof reorderRequestSchema>;

export const idParamsSchema = z.object({ id: z.uuid({ message: 'Invalid id' }) });

export const serviceDtoSchema = z.object({
  id: z.uuid(),
  groupId: z.uuid(),
  name: z.string(),
  description: z.string(),
  isPublic: z.boolean(),
  sortOrder: z.number().int(),
  /** A service with monitors can't be deleted (US-18). */
  monitorCount: z.number().int().nonnegative(),
});
export type ServiceDto = z.infer<typeof serviceDtoSchema>;

export const serviceGroupDtoSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  sortOrder: z.number().int(),
  services: z.array(serviceDtoSchema),
});
export type ServiceGroupDto = z.infer<typeof serviceGroupDtoSchema>;

/** GET /api/services: groups in order, each with its services in order. */
export const serviceListResponseSchema = z.object({ groups: z.array(serviceGroupDtoSchema) });
export type ServiceListResponse = z.infer<typeof serviceListResponseSchema>;

export const serviceGroupResponseSchema = z.object({ group: serviceGroupDtoSchema });
export const serviceResponseSchema = z.object({ service: serviceDtoSchema });
