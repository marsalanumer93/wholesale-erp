import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { createHmac, randomUUID, timingSafeEqual } from 'crypto';
import { createReadStream, createWriteStream, promises as fs, ReadStream } from 'fs';
import * as path from 'path';
import { Readable, Transform } from 'stream';
import { pipeline } from 'stream/promises';

export type StorageDriver = 'local' | 's3';
export interface StoredFile { id: string; bucket: string; key: string; contentType: string; sizeBytes: number }

/**
 * Where uploaded files live.
 *
 * - `s3`: any S3-compatible bucket (AWS, MinIO, R2). The browser uploads and downloads with presigned URLs.
 * - `local`: a folder on the API host, e.g. a NAS share mounted at STORAGE_LOCAL_PATH. The browser uses the same
 *   flow, but the "presigned" URLs point at the API's own /files/:id/content endpoint, signed with an HMAC so they
 *   expire and cannot be forged. Paths are relative (/api/v1/...), so they work through the Next.js proxy.
 */
@Injectable()
export class StorageService {
  private readonly log = new Logger(StorageService.name);
  readonly driver: StorageDriver;
  readonly bucket: string;
  private readonly root: string;
  private readonly secret: string;
  private s3?: S3Client;

  constructor(config: ConfigService) {
    const driver = (config.get<string>('STORAGE_DRIVER') ?? (config.get('S3_ENDPOINT') || config.get('S3_ACCESS_KEY') ? 's3' : 'local')).toLowerCase();
    if (driver !== 'local' && driver !== 's3') throw new Error(`STORAGE_DRIVER must be "local" or "s3", got "${driver}"`);
    this.driver = driver;
    if (driver === 's3') {
      this.bucket = config.get('S3_BUCKET', 'wholesale');
      // Only browser-facing URLs are signed here, so sign against the publicly reachable endpoint.
      this.s3 = new S3Client({ region: config.get('S3_REGION', 'us-east-1'), endpoint: config.get('S3_PUBLIC_ENDPOINT') || config.get('S3_ENDPOINT') || undefined, forcePathStyle: config.get('S3_FORCE_PATH_STYLE') === 'true', credentials: { accessKeyId: config.get('S3_ACCESS_KEY', ''), secretAccessKey: config.get('S3_SECRET_KEY', '') } });
    } else {
      this.bucket = 'local';
      this.root = path.resolve(config.get('STORAGE_LOCAL_PATH', './storage'));
      this.secret = config.get('STORAGE_SIGNING_SECRET') || config.get('JWT_ACCESS_SECRET') || '';
      if (!this.secret) throw new Error('Local storage needs STORAGE_SIGNING_SECRET or JWT_ACCESS_SECRET to sign file URLs');
      this.log.log(`Files are stored on local disk at ${this.root}`);
    }
  }

  newKey(purpose: string, fileName: string) {
    return `${purpose}/${new Date().toISOString().slice(0, 7)}/${randomUUID()}-${fileName.replace(/[^\w.-]/g, '_')}`;
  }

  async uploadUrl(f: StoredFile, expiresIn = 600): Promise<string> {
    if (this.s3) return getSignedUrl(this.s3, new PutObjectCommand({ Bucket: f.bucket, Key: f.key, ContentType: f.contentType, ContentLength: f.sizeBytes }), { expiresIn });
    return this.localUrl(f.id, 'put', expiresIn);
  }

  async downloadUrl(f: StoredFile, expiresIn = 300): Promise<string> {
    if (this.s3) return getSignedUrl(this.s3, new GetObjectCommand({ Bucket: f.bucket, Key: f.key }), { expiresIn });
    return this.localUrl(f.id, 'get', expiresIn);
  }

  // ---- local driver ----

  private localUrl(id: string, op: 'get' | 'put', expiresIn: number) {
    const exp = Math.floor(Date.now() / 1000) + expiresIn;
    return `/api/v1/files/${id}/content?op=${op}&exp=${exp}&sig=${this.sign(id, op, exp)}`;
  }

  private sign(id: string, op: string, exp: number) {
    return createHmac('sha256', this.secret).update(`file:${id}:${op}:${exp}`).digest('base64url');
  }

  verify(id: string, op: string, exp: string, sig: string): boolean {
    const e = Number(exp);
    if (!Number.isInteger(e) || e < Date.now() / 1000 || typeof sig !== 'string') return false;
    const want = Buffer.from(this.sign(id, op, e));
    const got = Buffer.from(sig);
    return want.length === got.length && timingSafeEqual(want, got);
  }

  /** Absolute path of a key, refusing anything that would escape the storage root. */
  private pathFor(key: string) {
    const p = path.resolve(this.root, key);
    if (!p.startsWith(this.root + path.sep)) throw new Error('Invalid storage key');
    return p;
  }

  /** Streams the request body to disk, at most maxBytes; writes to a temp file first so readers never see a partial file. */
  async write(key: string, body: Readable, maxBytes: number): Promise<number> {
    const dest = this.pathFor(key);
    await fs.mkdir(path.dirname(dest), { recursive: true });
    const tmp = `${dest}.${randomUUID()}.part`;
    let size = 0;
    const limit = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        size += chunk.length;
        cb(size > maxBytes ? new PayloadTooLarge() : null, chunk);
      },
    });
    try {
      await pipeline(body, limit, createWriteStream(tmp, { flags: 'wx' }));
      await fs.rename(tmp, dest);
      return size;
    } catch (e) {
      await fs.rm(tmp, { force: true });
      throw e;
    }
  }

  async read(key: string): Promise<{ stream: ReadStream; size: number } | null> {
    const p = this.pathFor(key);
    try {
      const st = await fs.stat(p);
      return { stream: createReadStream(p), size: st.size };
    } catch (e: any) {
      if (e.code === 'ENOENT') return null;
      throw e;
    }
  }
}

export class PayloadTooLarge extends Error {
  constructor() { super('Upload is larger than declared'); }
}
