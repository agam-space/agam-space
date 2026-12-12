import { createZodDto } from 'nestjs-zod';
import {
  NameHashMigrationItemsResponseSchema,
  NameHashMigrationUpdateResponseSchema,
  NameHashMigrationUpdateSchema,
} from '@agam-space/shared-types';

export class NameHashMigrationItemsResponseDto extends createZodDto(
  NameHashMigrationItemsResponseSchema
) {}

export class NameHashMigrationUpdateDto extends createZodDto(NameHashMigrationUpdateSchema) {}

export class NameHashMigrationUpdateResponseDto extends createZodDto(
  NameHashMigrationUpdateResponseSchema
) {}
