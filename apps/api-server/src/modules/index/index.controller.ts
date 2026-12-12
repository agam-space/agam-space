import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';

import { AuthRequired, CurrentUser } from '@/modules/auth/auth.decorator';
import { AuthenticatedUser } from '@/modules/auth/dto/auth.dto';
import { IndexEntriesResponse, IndexRevisionResponse } from '@agam-space/shared-types';

import { IndexEntriesResponseDto, IndexRevisionResponseDto } from './dto/index.dto';
import { clampIndexLimit, IndexService } from './index.service';

@ApiTags('Index')
@ApiBearerAuth()
@AuthRequired()
@Controller('index')
export class IndexController {
  constructor(private readonly indexService: IndexService) {}

  @Get('entries')
  @ApiOperation({ summary: 'Export active file and folder metadata for the local search index' })
  @ApiQuery({
    name: 'cursor',
    required: false,
    description: 'Return entries whose id is greater than this cursor',
    type: String,
  })
  @ApiQuery({
    name: 'limit',
    required: false,
    description: 'Maximum entries per page (1-500, default 500)',
    type: Number,
    example: 500,
  })
  @ApiResponse({
    status: 200,
    description: 'Page of index entries with the revision they were read at',
    type: IndexEntriesResponseDto,
  })
  async getEntries(
    @CurrentUser() user: AuthenticatedUser,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string
  ): Promise<IndexEntriesResponse> {
    return this.indexService.getEntries(user.id, cursor || undefined, clampIndexLimit(limit));
  }

  @Get('revision')
  @ApiOperation({ summary: 'Get the current content revision for the local search index' })
  @ApiResponse({
    status: 200,
    description: 'Current content revision',
    type: IndexRevisionResponseDto,
  })
  async getRevision(@CurrentUser() user: AuthenticatedUser): Promise<IndexRevisionResponse> {
    const revision = await this.indexService.getRevision(user.id);
    return { revision };
  }
}
