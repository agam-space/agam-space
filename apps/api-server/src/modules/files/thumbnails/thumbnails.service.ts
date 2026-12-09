import { Readable } from 'node:stream';

import {
  BadRequestException,
  forwardRef,
  Inject,
  Injectable,
  NotFoundException,
  PayloadTooLargeException,
} from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';

import { DATABASE_CONNECTION, FileThumbnailEntity, fileThumbnails } from '@/database';
import { FileStatus } from '@agam-space/shared-types';

import { FilesService } from '../files.service';
import { StorageService, ThumbnailTooLargeError } from '@/modules/storage/storage.abstract';

const THUMBNAIL_MAX_BYTES = 200 * 1024;
const THUMBNAIL_MAX_DIMENSION = 1024;
const THUMBNAIL_MIME_TYPES = ['image/webp', 'image/jpeg'];

export interface ThumbnailUploadInput {
  mime?: string | string[];
  width?: string | string[];
  height?: string | string[];
  version?: string | string[];
  contentLength?: string | string[];
  stream: Readable;
}

@Injectable()
export class ThumbnailsService {
  constructor(
    @Inject(DATABASE_CONNECTION) private readonly db: ReturnType<typeof drizzle>,
    private readonly storageService: StorageService,
    @Inject(forwardRef(() => FilesService))
    private readonly filesService: FilesService
  ) {}

  async upsertThumbnail(
    userId: string,
    fileId: string,
    input: ThumbnailUploadInput
  ): Promise<{ revision: number }> {
    await this.filesService.getFileEntity(userId, fileId, { status: FileStatus.ACTIVE });

    const mime = this.readString(input.mime);
    if (!mime || !THUMBNAIL_MIME_TYPES.includes(mime)) {
      throw new BadRequestException('Unsupported thumbnail MIME type');
    }

    const width = this.readDimension(input.width, 'x-thumbnail-width');
    const height = this.readDimension(input.height, 'x-thumbnail-height');
    const generatorVersion = this.readVersion(input.version);
    this.assertContentLength(input.contentLength);

    let saved: { size: number; storagePath: string; checksum: string };
    try {
      saved = await this.storageService.saveThumbnailStream(
        userId,
        fileId,
        input.stream,
        THUMBNAIL_MAX_BYTES
      );
    } catch (e) {
      if (e instanceof ThumbnailTooLargeError) {
        throw new PayloadTooLargeException('Thumbnail exceeds 200KB limit');
      }
      throw e;
    }

    const [row] = await this.db
      .insert(fileThumbnails)
      .values({
        fileId,
        ownerId: userId,
        mime,
        width,
        height,
        byteSize: saved.size,
        checksum: saved.checksum,
        generatorVersion,
        revision: 1,
        storagePath: saved.storagePath,
      })
      .onConflictDoUpdate({
        target: fileThumbnails.fileId,
        set: {
          ownerId: userId,
          mime,
          width,
          height,
          byteSize: saved.size,
          checksum: saved.checksum,
          generatorVersion,
          revision: sql`${fileThumbnails.revision} + 1`,
          storagePath: saved.storagePath,
          updatedAt: new Date(),
        },
      })
      .returning({ revision: fileThumbnails.revision });

    return { revision: row.revision };
  }

  async getThumbnail(
    userId: string,
    fileId: string,
    version?: string
  ): Promise<{ stream: Readable; thumbnail: FileThumbnailEntity }> {
    const file = await this.filesService.getFileEntity(userId, fileId);
    const unavailable = [FileStatus.PENDING, FileStatus.DELETED, FileStatus.TRASHED];
    if (unavailable.includes(file.status as FileStatus)) {
      throw new NotFoundException('File is not available');
    }

    return this.readThumbnail(userId, fileId, version);
  }

  /** Caller must have already verified access to the file (owner or share). */
  async readThumbnail(
    userId: string,
    fileId: string,
    version?: string
  ): Promise<{ stream: Readable; thumbnail: FileThumbnailEntity }> {
    const [thumbnail] = await this.db
      .select()
      .from(fileThumbnails)
      .where(and(eq(fileThumbnails.fileId, fileId), eq(fileThumbnails.ownerId, userId)))
      .limit(1);

    if (!thumbnail) {
      throw new NotFoundException('Thumbnail not found');
    }

    if (version !== undefined && version !== '') {
      const parsed = Number(version);
      if (!Number.isInteger(parsed) || parsed !== thumbnail.revision) {
        throw new NotFoundException('Thumbnail not found');
      }
    }

    const stream = await this.storageService.readThumbnailStream(userId, fileId);
    return { stream, thumbnail };
  }

  private readString(value?: string | string[]): string | undefined {
    if (Array.isArray(value)) return value[0];
    return value;
  }

  private readDimension(value: string | string[] | undefined, header: string): number {
    const raw = this.readString(value);
    if (raw === undefined || raw === '') {
      throw new BadRequestException(`Missing ${header} header`);
    }
    const parsed = Number(raw);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > THUMBNAIL_MAX_DIMENSION) {
      throw new BadRequestException(`Invalid ${header} header`);
    }
    return parsed;
  }

  private readVersion(value: string | string[] | undefined): number {
    const raw = this.readString(value);
    if (raw === undefined || raw === '') {
      throw new BadRequestException('Missing x-thumbnail-version header');
    }
    const parsed = Number(raw);
    if (!Number.isInteger(parsed) || parsed < 0) {
      throw new BadRequestException('Invalid x-thumbnail-version header');
    }
    return parsed;
  }

  private assertContentLength(value: string | string[] | undefined): void {
    const raw = this.readString(value);
    if (raw === undefined || raw === '') return;
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed > THUMBNAIL_MAX_BYTES) {
      throw new PayloadTooLargeException('Thumbnail exceeds 200KB limit');
    }
  }
}
