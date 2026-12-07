import {
  forwardRef,
  Inject,
  Injectable,
  BadRequestException,
  NotFoundException,
} from '@nestjs/common';
import { drizzle } from 'drizzle-orm/postgres-js';
import { and, desc, eq } from 'drizzle-orm';
import { DATABASE_CONNECTION } from '@/database/database.providers';
import { FavoriteEntity, favorites } from '@/database/schema';
import { FilesService } from '@/modules/files/files.service';
import { FoldersService } from '@/modules/folders/folders.service';
import { FavoriteItem, FavoriteItemSchema, FavoriteList } from '@agam-space/shared-types';

export type FavoriteItemType = 'file' | 'folder';

@Injectable()
export class FavoritesService {
  constructor(
    @Inject(DATABASE_CONNECTION) private readonly db: ReturnType<typeof drizzle>,
    @Inject(forwardRef(() => FoldersService))
    private readonly foldersService: FoldersService,
    @Inject(forwardRef(() => FilesService))
    private readonly filesService: FilesService
  ) {}

  async addFavorite(userId: string, rawItemType: string, itemId: string): Promise<FavoriteItem> {
    const itemType = this.parseItemType(rawItemType);
    await this.assertItemOwnership(userId, itemType, itemId);

    const [favorite] = await this.db
      .insert(favorites)
      .values({ userId, itemId, itemType })
      .onConflictDoNothing()
      .returning();

    if (favorite) {
      return this.toDto(favorite);
    }

    const [existing] = await this.db
      .select()
      .from(favorites)
      .where(
        and(
          eq(favorites.userId, userId),
          eq(favorites.itemId, itemId),
          eq(favorites.itemType, itemType)
        )
      )
      .limit(1);

    if (!existing) {
      throw new NotFoundException('Favorite not found');
    }

    return this.toDto(existing);
  }

  async removeFavorite(userId: string, rawItemType: string, itemId: string): Promise<void> {
    const itemType = this.parseItemType(rawItemType);

    await this.db
      .delete(favorites)
      .where(
        and(
          eq(favorites.userId, userId),
          eq(favorites.itemId, itemId),
          eq(favorites.itemType, itemType)
        )
      );
  }

  async listFavorites(userId: string): Promise<FavoriteList> {
    const rows = await this.db
      .select()
      .from(favorites)
      .where(eq(favorites.userId, userId))
      .orderBy(desc(favorites.createdAt));

    return rows.map(row => this.toDto(row));
  }

  private parseItemType(itemType: string): FavoriteItemType {
    if (itemType !== 'file' && itemType !== 'folder') {
      throw new BadRequestException('Invalid item type');
    }

    return itemType;
  }

  private async assertItemOwnership(
    userId: string,
    itemType: FavoriteItemType,
    itemId: string
  ): Promise<void> {
    if (itemType === 'folder') {
      await this.foldersService.getFolder(userId, itemId);
      return;
    }

    await this.filesService.getFileEntity(userId, itemId);
  }

  private toDto(favorite: FavoriteEntity): FavoriteItem {
    return FavoriteItemSchema.parse({
      itemId: favorite.itemId,
      itemType: favorite.itemType,
      favoritedAt: favorite.createdAt,
    });
  }
}
