import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Req, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiExcludeEndpoint, ApiTags } from '@nestjs/swagger';
import { IsIn, IsInt, IsString, Max, Min } from 'class-validator';
import type { Request, Response } from 'express';
import { PrismaService } from '../../common/prisma.service';
import { AuthUser, CurrentUser, Public } from '../../common/auth/decorators';
import { forbidden } from '../../common/errors';
import { PayloadTooLarge, StorageService, StoredFile } from './storage.service';

const ALLOWED = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf', 'text/csv', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'];
class UploadDto { @IsString() fileName: string; @IsIn(ALLOWED) contentType: string; @IsInt() @Min(1) @Max(25 * 1024 * 1024) sizeBytes: number; @IsIn(['product', 'customer', 'pod', 'expense', 'supplier-invoice']) purpose: string }

/**
 * Uploads go straight from the browser to storage with short-lived signed URLs; the API records metadata.
 * Storage is an S3-compatible bucket or a local folder (e.g. a NAS share) — see StorageService.
 * Product images are public-read through /files/public/:id; everything else needs auth.
 */
@ApiTags('Files') @ApiBearerAuth()
@Controller('files')
export class FilesController {
  constructor(private readonly prisma: PrismaService, private readonly storage: StorageService) {}

  @Post('upload-url')
  async uploadUrl(@Body() b: UploadDto, @CurrentUser() u: AuthUser) {
    if (u.type === 'CUSTOMER' && b.purpose !== 'customer') throw forbidden('Not allowed');
    const key = this.storage.newKey(b.purpose, b.fileName);
    const file = await this.prisma.fileObject.create({ data: { bucket: this.storage.bucket, key, fileName: b.fileName, contentType: b.contentType, sizeBytes: b.sizeBytes, uploadedBy: u.id } });
    return { fileId: file.id, uploadUrl: await this.storage.uploadUrl(file), key };
  }

  @Get(':id/url')
  async downloadUrl(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) {
    const f = await this.prisma.fileObject.findUniqueOrThrow({ where: { id } });
    if (u.type === 'CUSTOMER' && f.uploadedBy !== u.id && !f.key.startsWith('product/')) throw forbidden('Not allowed');
    return { url: await this.storage.downloadUrl(f) };
  }

  /** Product images as a plain <img src>: streamed from local storage, or a redirect to a signed S3 URL. */
  @Public() @Get('public/:id')
  async publicFile(@Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const f = await this.prisma.fileObject.findUniqueOrThrow({ where: { id } });
    if (!f.key.startsWith('product/')) throw forbidden('Not public');
    if (this.storage.driver === 's3') return res.redirect(302, await this.storage.downloadUrl(f, 3600));
    return this.send(f, res, 'public, max-age=3600');
  }

  // ---- local storage only: targets of the signed URLs that StorageService hands out ----

  @Public() @ApiExcludeEndpoint() @Put(':id/content') @HttpCode(200)
  async putContent(@Param('id', ParseUUIDPipe) id: string, @Query() q: Record<string, string>, @Req() req: Request, @Res() res: Response) {
    if (this.storage.driver !== 'local' || q.op !== 'put' || !this.storage.verify(id, 'put', q.exp, q.sig)) return void res.status(403).json({ statusCode: 403, message: 'Invalid or expired upload URL' });
    const f = await this.prisma.fileObject.findUniqueOrThrow({ where: { id } });
    const type = (req.headers['content-type'] ?? '').split(';')[0].trim();
    if (type !== f.contentType) return void res.status(400).json({ statusCode: 400, message: `Content-Type must be ${f.contentType}` });
    if (Number(req.headers['content-length'] ?? 0) > f.sizeBytes) return void res.status(413).json({ statusCode: 413, message: 'Upload is larger than declared' });
    try {
      const size = await this.storage.write(f.key, req, f.sizeBytes);
      if (size !== f.sizeBytes) await this.prisma.fileObject.update({ where: { id }, data: { sizeBytes: size } });
      res.json({ ok: true, size });
    } catch (e) {
      if (e instanceof PayloadTooLarge) return void res.status(413).json({ statusCode: 413, message: e.message });
      throw e;
    }
  }

  @Public() @ApiExcludeEndpoint() @Get(':id/content')
  async getContent(@Param('id', ParseUUIDPipe) id: string, @Query() q: Record<string, string>, @Res() res: Response) {
    if (this.storage.driver !== 'local' || q.op !== 'get' || !this.storage.verify(id, 'get', q.exp, q.sig)) return void res.status(403).json({ statusCode: 403, message: 'Invalid or expired download URL' });
    const f = await this.prisma.fileObject.findUniqueOrThrow({ where: { id } });
    return this.send(f, res, 'private, max-age=300');
  }

  private async send(f: StoredFile & { fileName: string }, res: Response, cache: string) {
    const file = await this.storage.read(f.key);
    if (!file) return void res.status(404).json({ statusCode: 404, message: 'File content not found' });
    const inline = f.contentType.startsWith('image/') || f.contentType === 'application/pdf';
    res.set({
      'Content-Type': f.contentType,
      'Content-Length': String(file.size),
      'Cache-Control': cache,
      'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.fileName)}`,
      'Cross-Origin-Resource-Policy': 'same-site',
    });
    file.stream.on('error', () => res.destroy()).pipe(res);
  }
}
