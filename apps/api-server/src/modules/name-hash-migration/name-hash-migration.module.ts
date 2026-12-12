import { Module } from '@nestjs/common';

import { DatabaseModule } from '@/database';
import { AuthModule } from '@/modules/auth/auth.module';

import { NameHashMigrationController } from './name-hash-migration.controller';
import { NameHashMigrationService } from './name-hash-migration.service';

@Module({
  imports: [DatabaseModule, AuthModule],
  controllers: [NameHashMigrationController],
  providers: [NameHashMigrationService],
  exports: [NameHashMigrationService],
})
export class NameHashMigrationModule {}
