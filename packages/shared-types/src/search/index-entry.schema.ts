import { z } from 'zod';
import { BASE64_REGEX, bigintSchema, datetimeSchema, UlidSchema } from '../common.schema';

/**
 * One entry in the bulk metadata export used to build the local search index.
 * Contains no plaintext: the name is only available as `nameHint`, an envelope
 * encrypted client-side with the per-user index key.
 */
export const IndexEntrySchema = z.object({
  id: UlidSchema,
  parentId: UlidSchema.nullish(),
  kind: z.enum(['file', 'folder']),
  nameHint: z.string().max(512).regex(BASE64_REGEX, 'Invalid base64 encoded name hint').nullish(),
  size: bigintSchema.nullish(),
  createdAt: datetimeSchema,
  updatedAt: datetimeSchema,
  thumbnailRevision: z.number().int().nonnegative().nullish(),
});

export const IndexEntriesResponseSchema = z.object({
  revision: z.number().int().nonnegative(),
  items: z.array(IndexEntrySchema),
  nextCursor: z.string().nullish(),
});

export const IndexRevisionResponseSchema = z.object({
  revision: z.number().int().nonnegative(),
});

export type IndexEntry = z.infer<typeof IndexEntrySchema>;
export type IndexEntriesResponse = z.infer<typeof IndexEntriesResponseSchema>;
export type IndexRevisionResponse = z.infer<typeof IndexRevisionResponseSchema>;
