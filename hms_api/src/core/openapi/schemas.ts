import { z } from 'zod';

/** Format error standar semua endpoint. */
export const errorResponseSchema = z
  .object({
    error: z.object({
      code: z.string().meta({ example: 'VALIDATION_FAILED' }),
      message: z.string().meta({ example: 'Data yang dikirim tidak valid' }),
      details: z.unknown().optional(),
    }),
  })
  .meta({ id: 'ErrorResponse' });

export const jsonContent = <T extends z.ZodType>(schema: T) => ({
  'application/json': { schema },
});
