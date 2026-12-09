import { Controller, Get, HttpCode, HttpStatus, Param, Put, Query, Req, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { FastifyReply, FastifyRequest } from 'fastify';

import { AuthRequired, CurrentUser } from '@/modules/auth/auth.decorator';
import { AuthenticatedUser } from '@/modules/auth/dto/auth.dto';
import { cleanupRequestStream } from '@/common/helpers/stream.utils';
import { sendThumbnailStream } from '@/common/helpers/response.utils';

import { ThumbnailsService } from './thumbnails.service';

@ApiTags('File Thumbnails')
@Controller('files/:fileId/thumbnail')
@AuthRequired()
@ApiBearerAuth()
export class ThumbnailsController {
  constructor(private readonly thumbnailsService: ThumbnailsService) {}

  @Put()
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 600, ttl: 60_000 } })
  @ApiOperation({ summary: 'Upload or replace an encrypted thumbnail' })
  @ApiResponse({ status: 200, description: 'Thumbnail stored' })
  async uploadThumbnail(
    @Param('fileId') fileId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: FastifyRequest
  ): Promise<{ revision: number }> {
    const result = await this.thumbnailsService.upsertThumbnail(user.id, fileId, {
      mime: req.headers['x-thumbnail-mime'],
      width: req.headers['x-thumbnail-width'],
      height: req.headers['x-thumbnail-height'],
      version: req.headers['x-thumbnail-version'],
      contentLength: req.headers['content-length'],
      stream: req.raw,
    });

    cleanupRequestStream(req.raw);

    return result;
  }

  @Get()
  @Throttle({ default: { limit: 600, ttl: 60_000 } })
  @ApiOperation({ summary: 'Download an encrypted thumbnail' })
  @ApiResponse({ status: 200, description: 'Raw encrypted thumbnail' })
  async downloadThumbnail(
    @Param('fileId') fileId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Query('v') version: string | undefined,
    @Res() response: FastifyReply
  ): Promise<void> {
    const { stream, thumbnail } = await this.thumbnailsService.getThumbnail(
      user.id,
      fileId,
      version
    );

    await sendThumbnailStream(response, stream, thumbnail);
  }
}
