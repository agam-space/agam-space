import { createZodDto } from 'nestjs-zod';
import { IndexEntriesResponseSchema, IndexRevisionResponseSchema } from '@agam-space/shared-types';

export class IndexEntriesResponseDto extends createZodDto(IndexEntriesResponseSchema) {}

export class IndexRevisionResponseDto extends createZodDto(IndexRevisionResponseSchema) {}
