import { createZodDto } from 'nestjs-zod';
import { FavoriteItemSchema } from '@agam-space/shared-types';

export class FavoriteItemDto extends createZodDto(FavoriteItemSchema) {}
