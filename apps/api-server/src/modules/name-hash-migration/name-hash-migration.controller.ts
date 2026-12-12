import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';

import { AuthRequired, CurrentUser } from '@/modules/auth/auth.decorator';
import { AuthenticatedUser } from '@/modules/auth/dto/auth.dto';
import {
  NameHashMigrationItemsResponse,
  NameHashMigrationUpdateResponse,
} from '@agam-space/shared-types';

import {
  NameHashMigrationItemsResponseDto,
  NameHashMigrationUpdateDto,
  NameHashMigrationUpdateResponseDto,
} from './dto/name-hash-migration.dto';
import {
  clampNameHashMigrationLimit,
  NameHashMigrationService,
} from './name-hash-migration.service';

@ApiTags('Migrations')
@ApiBearerAuth()
@AuthRequired()
@Controller('migrations/name-hash')
export class NameHashMigrationController {
  constructor(private readonly nameHashMigrationService: NameHashMigrationService) {}

  @Get('items')
  @ApiOperation({ summary: 'Export file and folder name hashes that need the keyed migration' })
  @ApiQuery({
    name: 'cursor',
    required: false,
    description: 'Return entries whose id is greater than this cursor',
    type: String,
  })
  @ApiQuery({
    name: 'limit',
    required: false,
    description: 'Maximum items per page (1-500, default 500)',
    type: Number,
    example: 500,
  })
  @ApiQuery({
    name: 'pending',
    required: false,
    description: 'Only return rows whose name hash has no version prefix',
    enum: ['1'],
  })
  @ApiResponse({
    status: 200,
    description: 'Page of name hash migration items',
    type: NameHashMigrationItemsResponseDto,
  })
  async getItems(
    @CurrentUser() user: AuthenticatedUser,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
    @Query('pending') pending?: string
  ): Promise<NameHashMigrationItemsResponse> {
    return this.nameHashMigrationService.getItems(
      user.id,
      cursor || undefined,
      clampNameHashMigrationLimit(limit),
      pending === '1'
    );
  }

  @Post()
  @ApiOperation({ summary: 'Write keyed name hash tokens for the current user' })
  @ApiResponse({
    status: 201,
    description: 'Number of owned rows updated',
    type: NameHashMigrationUpdateResponseDto,
  })
  async updateNameHashes(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: NameHashMigrationUpdateDto
  ): Promise<NameHashMigrationUpdateResponse> {
    return this.nameHashMigrationService.updateNameHashes(user.id, body.items);
  }
}
