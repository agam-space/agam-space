import { FastifyReply } from 'fastify';
import { Readable } from 'stream';

interface ChunkInfo {
  approxSize: number;
  checksum: string;
}

/**
 * Send a file chunk stream as response with appropriate headers
 */
export async function sendChunkStream(
  response: FastifyReply,
  stream: Readable,
  chunk: ChunkInfo
): Promise<any> {
  response.header('accept-ranges', 'bytes');
  response.header('etag', `"${chunk.checksum}"`);
  response.header('cache-control', 'private, max-age=31536000, immutable');
  response.header('content-encoding', 'identity');
  response.header('content-type', 'application/octet-stream');

  stream.on('error', err => {
    console.error('Chunk stream error:', err);
  });

  response.header('content-length', chunk.approxSize);
  response.header('x-checksum', chunk.checksum);
  return response.send(stream);
}

interface ThumbnailInfo {
  byteSize: number;
  checksum: string;
  mime: string;
  width: number;
  height: number;
}

/**
 * Send an encrypted thumbnail stream with the decryption metadata headers.
 */
export async function sendThumbnailStream(
  response: FastifyReply,
  stream: Readable,
  thumbnail: ThumbnailInfo
): Promise<any> {
  response.header('etag', `"${thumbnail.checksum}"`);
  response.header('cache-control', 'private, max-age=31536000, immutable');
  response.header('content-type', 'application/octet-stream');
  response.header('content-length', thumbnail.byteSize);
  response.header('x-thumbnail-mime', thumbnail.mime);
  response.header('x-thumbnail-width', String(thumbnail.width));
  response.header('x-thumbnail-height', String(thumbnail.height));

  stream.on('error', err => {
    console.error('Thumbnail stream error:', err);
  });

  return response.send(stream);
}
