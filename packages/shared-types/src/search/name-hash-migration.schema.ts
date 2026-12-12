import { z } from 'zod';
import { BASE64_REGEX, UlidSchema } from '../common.schema';

/**
 * Keyed name hash token: version prefix plus a 64-character hex digest.
 * The version lets clients find rows that still carry a legacy, unkeyed hash
 * without adding a database column.
 */
export const NameHashTokenSchema = z
  .string()
  .max(100)
  .regex(/^v[0-9]+:[0-9a-f]{64}$/, 'Invalid name hash token');

export const NameHashMigrationItemSchema = z.object({
  id: UlidSchema,
  kind: z.enum(['file', 'folder']),
  parentId: UlidSchema.nullish(),
  nameHint: z
    .string()
    .max(512)
    .regex(BASE64_REGEX, 'Invalid base64 encoded name hint')
    .nullish(),
});

export const NameHashMigrationItemsResponseSchema = z.object({
  items: z.array(NameHashMigrationItemSchema),
  nextCursor: z.string().nullish(),
});

export const NameHashMigrationUpdateItemSchema = z.object({
  id: UlidSchema,
  kind: z.enum(['file', 'folder']),
  nameHash: NameHashTokenSchema,
});

export const NameHashMigrationUpdateSchema = z.object({
  items: z.array(NameHashMigrationUpdateItemSchema).min(1).max(500),
});

export const NameHashMigrationUpdateResponseSchema = z.object({
  updated: z.number().int().nonnegative(),
});

export type NameHashToken = z.infer<typeof NameHashTokenSchema>;
export type NameHashMigrationItem = z.infer<typeof NameHashMigrationItemSchema>;
export type NameHashMigrationItemsResponse = z.infer<typeof NameHashMigrationItemsResponseSchema>;
export type NameHashMigrationUpdate = z.infer<typeof NameHashMigrationUpdateSchema>;
export type NameHashMigrationUpdateResponse = z.infer<
  typeof NameHashMigrationUpdateResponseSchema
>;
