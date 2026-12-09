import { forwardRef, Module } from '@nestjs/common';

import { DatabaseModule } from '@/database';
import { AuthModule } from '../auth/auth.module';
import { StorageModule } from '../storage/storage.module';

import { FilesController } from './files.controller';
import { FilesService } from './files.service';

import { FileChunkService } from '@/modules/files/file-chunk.service';
import { FileChunksController } from '@/modules/files/file-chunks.controller';
import { ThumbnailsController } from '@/modules/files/thumbnails/thumbnails.controller';
import { ThumbnailsService } from '@/modules/files/thumbnails/thumbnails.service';
import { FoldersModule } from '@/modules/folders/folders.module';
import { UserQuotaModule } from '@/modules/quota/quota.module';
import { PendingFilesCleanupJob } from '@/modules/files/jobs/pending-files-cleanup.job';
import { PublicShareModule } from '@/modules/public-share/public-share.module';

@Module({
  imports: [
    DatabaseModule,
    StorageModule,
    AuthModule,
    FoldersModule,
    forwardRef(() => UserQuotaModule),
    forwardRef(() => PublicShareModule),
  ],
  controllers: [FilesController, FileChunksController, ThumbnailsController],
  providers: [FilesService, FileChunkService, ThumbnailsService, PendingFilesCleanupJob],
  exports: [FilesService, FileChunkService, ThumbnailsService],
})
export class FilesModule {}
