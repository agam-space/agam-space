import { Controller, Delete, Get, HttpCode, HttpStatus, Param, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiParam, ApiResponse, ApiTags } from '@nestjs/swagger';
import { AuthRequired, CurrentUser } from '@/modules/auth/auth.decorator';
import { AuthenticatedUser } from '@/modules/auth/dto/auth.dto';
import { FavoritesService } from './favorites.service';
import { FavoriteItemDto } from './dto/favorites.dto';
import { FavoriteItem, FavoriteList } from '@agam-space/shared-types';

@ApiTags('Favorites')
@ApiBearerAuth()
@AuthRequired()
@Controller('favorites')
export class FavoritesController {
  constructor(private readonly favoritesService: FavoritesService) {}

  @Put(':itemType/:itemId')
  @ApiOperation({ summary: 'Add an item to favorites (idempotent)' })
  @ApiParam({ name: 'itemType', enum: ['file', 'folder'] })
  @ApiResponse({
    status: 200,
    description: 'Item added to favorites',
    type: FavoriteItemDto,
  })
  async addFavorite(
    @Param('itemType') itemType: string,
    @Param('itemId') itemId: string,
    @CurrentUser() user: AuthenticatedUser
  ): Promise<FavoriteItem> {
    return this.favoritesService.addFavorite(user.id, itemType, itemId);
  }

  @Delete(':itemType/:itemId')
  @ApiOperation({ summary: 'Remove an item from favorites' })
  @ApiParam({ name: 'itemType', enum: ['file', 'folder'] })
  @ApiResponse({ status: 204, description: 'Item removed from favorites' })
  @HttpCode(HttpStatus.NO_CONTENT)
  async removeFavorite(
    @Param('itemType') itemType: string,
    @Param('itemId') itemId: string,
    @CurrentUser() user: AuthenticatedUser
  ): Promise<void> {
    await this.favoritesService.removeFavorite(user.id, itemType, itemId);
  }

  @Get()
  @ApiOperation({ summary: 'List favorites of the current user' })
  @ApiResponse({
    status: 200,
    description: 'List of favorites',
    type: [FavoriteItemDto],
  })
  async listFavorites(@CurrentUser() user: AuthenticatedUser): Promise<FavoriteList> {
    return this.favoritesService.listFavorites(user.id);
  }
}
