import { Module } from '@nestjs/common';
import { DatabaseModule } from '@/database';
import { AuthModule } from '@/modules/auth/auth.module';
import { FilesModule } from '@/modules/files/files.module';
import { FoldersModule } from '@/modules/folders/folders.module';
import { FavoritesService } from './favorites.service';
import { FavoritesController } from './favorites.controller';

@Module({
  imports: [DatabaseModule, AuthModule, FilesModule, FoldersModule],
  controllers: [FavoritesController],
  providers: [FavoritesService],
  exports: [FavoritesService],
})
export class FavoritesModule {}
