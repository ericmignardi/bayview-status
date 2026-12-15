import { z } from 'zod';

/** Response of `GET /api/health`. Contains no configuration or secrets. */
export const healthResponseSchema = z.object({
  status: z.literal('ok'),
  service: z.literal('api'),
  uptimeSec: z.number().int().nonnegative(),
  time: z.iso.datetime(),
});

export type HealthResponse = z.infer<typeof healthResponseSchema>;
