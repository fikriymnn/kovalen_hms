import { z } from 'zod';
import { errorResponseSchema, jsonContent } from './schemas.js';

/** Header hotel aktif, wajib untuk endpoint yang bergantung pada properti. */
export const propertyHeaderParams = z.object({
  'X-Property-Id': z.uuid().meta({ description: 'ID hotel aktif (dari `user.properties[].id` di respons login)' }),
});

export const errorResponse = (description: string) => ({ description, content: jsonContent(errorResponseSchema) });

/** Respons error umum untuk endpoint yang butuh login + properti + izin. */
export const protectedErrors = {
  '400': errorResponse('PROPERTY_REQUIRED atau VALIDATION_FAILED'),
  '401': errorResponse('UNAUTHENTICATED atau TOKEN_INVALID'),
  '403': errorResponse('PROPERTY_ACCESS_DENIED, FORBIDDEN atau PASSWORD_CHANGE_REQUIRED'),
};
