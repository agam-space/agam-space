import { Module } from '@nestjs/common';

import { DatabaseModule } from '@/database';
import { AuthModule } from '@/modules/auth/auth.module';

import { IndexController } from './index.controller';
import { IndexService } from './index.service';

@Module({
  imports: [DatabaseModule, AuthModule],
  controllers: [IndexController],
  providers: [IndexService],
  exports: [IndexService],
})
export class IndexModule {}
