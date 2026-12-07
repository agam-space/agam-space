import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';

import { AuthRequired, CurrentUser } from '../auth/auth.decorator';
import {
  CheckFileExistsDto,
  CreateFileDto,
  TrashFilesResponseDto,
  UpdateFileDto,
  BatchCheckExistsDto,
} from './dto/files.dto';
import { FilesService } from './files.service';
import { CompleteFileUploadDto, FileUploadStatusDto } from '@/modules/files/dto/upload.dto';
import { AuthenticatedUser } from '@/modules/auth/dto/auth.dto';
import { File, BatchCheckExistsResponse, FileSchema } from '@agam-space/shared-types';
import { FileDto, RestoreItemDto } from '@/modules/folders/dto/folder-content.dto';

@ApiBearerAuth()
@ApiTags('Files')
@Controller('files')
@AuthRequired()
export class FilesController {
  constructor(private readonly filesService: FilesService) {}
  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a new file' })
  @ApiResponse({
    status: HttpStatus.CREATED,
    description: 'File created successfully',
    type: FileDto,
  })
  async createFile(
    @CurrentUser() user: AuthenticatedUser,
    @Body() createFileDto: CreateFileDto
  ): Promise<FileDto> {
    return this.filesService.createFile(user.id, createFileDto);
  }

  @Put(':fileId/complete')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Complete file upload' })
  @ApiBody({ type: CompleteFileUploadDto })
  @ApiResponse({ status: HttpStatus.CREATED, description: 'File upload completed' })
  async completeFileUpload(
    @CurrentUser() user: AuthenticatedUser,
    @Param('fileId') fileId: string,
    @Body() dto: CompleteFileUploadDto
  ): Promise<FileDto> {
    return this.filesService.markFileAsComplete(user.id, fileId, dto.checksum);
  }

  @Get('recent')
  @ApiOperation({ summary: 'List recently modified files of the current user' })
  @ApiQuery({
    name: 'limit',
    required: false,
    description: 'Maximum number of files to retrieve',
    type: Number,
    example: 50,
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Recent files retrieved successfully',
    type: [FileDto],
  })
  async getRecentFiles(
    @CurrentUser() user: AuthenticatedUser,
    @Query('limit') limit: number = 50
  ): Promise<FileDto[]> {
    const parsedLimit = Number(limit);
    const clampedLimit = Number.isFinite(parsedLimit)
      ? Math.min(Math.max(Math.trunc(parsedLimit), 1), 200)
      : 50;

    const recentFiles = await this.filesService.getRecentFiles(user.id, clampedLimit);
    return recentFiles.map(file => FileSchema.parse(file));
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get file by ID' })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'File retrieved successfully',
    type: FileDto,
  })
  async getFile(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string): Promise<FileDto> {
    return this.filesService.getFile(user.id, id);
  }

  @Patch(':fileId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Update file data' })
  @ApiBody({ type: UpdateFileDto })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'File metadata updated successfully',
    type: FileDto,
  })
  async updateFile(
    @CurrentUser() user: AuthenticatedUser,
    @Param('fileId') fileId: string,
    @Body() updateData: UpdateFileDto
  ): Promise<File> {
    return this.filesService.updateFile(user.id, fileId, updateData);
  }

  @Patch(':id/trash')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Mark file as trashed' })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'File marked as trashed successfully',
  })
  async trashFile(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string): Promise<void> {
    await this.filesService.trashFile(user.id, id);
  }

  // batch trash files
  @Patch('batch/trash')
  @HttpCode(HttpStatus.OK)
  @ApiBody({ type: [String], description: 'Array of file IDs to be trashed' })
  @ApiOperation({ summary: 'Batch mark files as trashed' })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Files marked as trashed successfully',
    type: TrashFilesResponseDto,
  })
  async batchTrashFiles(
    @CurrentUser() user: AuthenticatedUser,
    @Body('fileIds') fileIds: string[]
  ): Promise<TrashFilesResponseDto> {
    const failedIds = await this.filesService.trashFiles(user.id, fileIds);
    return {
      failedIds: failedIds && failedIds.length > 0 ? failedIds : undefined,
    };
  }

  // delete file permanently
  @Delete(':fileId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Delete file permanently' })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'File deleted permanently successfully ',
  })
  async deleteFile(
    @CurrentUser() user: AuthenticatedUser,
    @Param('fileId') fileId: string,
    @Query('force') force: boolean = false
  ): Promise<void> {
    await this.filesService.deleteFile(user.id, fileId, force);
  }

  @Patch(':id/restore')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Restore trashed file' })
  @ApiBody({ type: RestoreItemDto, required: false })
  @ApiResponse({
    status: HttpStatus.NO_CONTENT,
    description: 'File restored successfully',
  })
  async restoreFile(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() restoreItemDto?: RestoreItemDto
  ): Promise<void> {
    await this.filesService.restoreFile(user.id, id, restoreItemDto);
  }

  @Get(':id/upload/status')
  @ApiOperation({ summary: 'Get file upload status' })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'File upload status retrieved successfully',
    type: FileUploadStatusDto,
  })
  async getFileUploadStatus(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string
  ): Promise<FileUploadStatusDto> {
    return this.filesService.fileUploadStatus(user.id, id);
  }

  // check if file nameHash exists in selected folder
  @Get('/exists/name-hash')
  @ApiOperation({ summary: 'Check if file nameHash exists in folder' })
  @ApiQuery({ name: 'nameHash', type: String, required: true })
  @ApiQuery({ name: 'parentId', type: String, required: false })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'File nameHash existence checked successfully',
    type: Boolean,
  })
  async checkFileNameHashExists(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: CheckFileExistsDto
  ): Promise<{
    exists: boolean;
    id: string | null;
  }> {
    const exitingId = await this.filesService.checkFileNameHashExists(
      user.id,
      query.parentId,
      query.nameHash
    );
    return {
      exists: !!exitingId,
      id: exitingId || null,
    };
  }

  // Batch check if multiple nameHashes exist
  @Post('/batch/check-exists')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Batch check if file nameHashes exist' })
  @ApiBody({ type: BatchCheckExistsDto })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Batch name existence check completed',
  })
  async batchCheckExists(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: BatchCheckExistsDto
  ): Promise<BatchCheckExistsResponse> {
    const results = await this.filesService.batchCheckNameExists(
      user.id,
      dto.checks as Array<{ parentId: string | null; nameHash: string }>
    );
    return { results };
  }
}
