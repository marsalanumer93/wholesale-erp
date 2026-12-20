import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Redirect } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ConfigService } from '@nestjs/config';
import { IsIn, IsInt, IsString, Max, Min } from 'class-validator';
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { randomUUID } from 'crypto';
import { PrismaService } from '../../common/prisma.service';
import { AuthUser, CurrentUser, Public } from '../../common/auth/decorators';
import { forbidden } from '../../common/errors';

const ALLOWED = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf', 'text/csv', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'];
class UploadDto { @IsString() fileName: string; @IsIn(ALLOWED) contentType: string; @IsInt() @Min(1) @Max(25 * 1024 * 1024) sizeBytes: number; @IsIn(['product', 'customer', 'pod', 'expense', 'supplier-invoice']) purpose: string }

/**
 * S3-compatible storage via presigned URLs: the browser uploads straight to
 * the bucket; the API only records metadata. Product images are public-read
 * through /files/public/:id; everything else needs auth.
 */
@ApiTags('Files') @ApiBearerAuth()
@Controller('files')
export class FilesController {
  private s3: S3Client; private bucket: string;
  constructor(private readonly config: ConfigService, private readonly prisma: PrismaService) {
    // This controller only signs URLs that the browser uses, so sign against the publicly reachable endpoint.
    this.bucket = config.get('S3_BUCKET', 'wholesale');
    this.s3 = new S3Client({ region: config.get('S3_REGION', 'us-east-1'), endpoint: config.get('S3_PUBLIC_ENDPOINT') || config.get('S3_ENDPOINT') || undefined, forcePathStyle: config.get('S3_FORCE_PATH_STYLE') === 'true', requestChecksumCalculation: 'WHEN_REQUIRED', responseChecksumValidation: 'WHEN_REQUIRED', credentials: { accessKeyId: config.get('S3_ACCESS_KEY', ''), secretAccessKey: config.get('S3_SECRET_KEY', '') } });
  }

  @Post('upload-url')
  async uploadUrl(@Body() b: UploadDto, @CurrentUser() u: AuthUser) {
    if (u.type === 'CUSTOMER' && b.purpose !== 'customer') throw forbidden('Not allowed');
    const key = `${b.purpose}/${new Date().toISOString().slice(0, 7)}/${randomUUID()}-${b.fileName.replace(/[^\w.-]/g, '_')}`;
    const file = await this.prisma.fileObject.create({ data: { bucket: this.bucket, key, fileName: b.fileName, contentType: b.contentType, sizeBytes: b.sizeBytes, uploadedBy: u.id } });
    const url = await getSignedUrl(this.s3, new PutObjectCommand({ Bucket: this.bucket, Key: key, ContentType: b.contentType, ContentLength: b.sizeBytes }), { expiresIn: 600 });
    return { fileId: file.id, uploadUrl: url, key };
  }

  @Get(':id/url')
  async downloadUrl(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) {
    const f = await this.prisma.fileObject.findUniqueOrThrow({ where: { id } });
    if (u.type === 'CUSTOMER' && f.uploadedBy !== u.id && !f.key.startsWith('product/')) throw forbidden('Not allowed');
    return { url: await getSignedUrl(this.s3, new GetObjectCommand({ Bucket: f.bucket, Key: f.key }), { expiresIn: 300 }) };
  }

  /** Redirects to a short-lived signed URL so product images work as plain <img src>. */
  @Public() @Get('public/:id') @Redirect(undefined, 302)
  async publicUrl(@Param('id', ParseUUIDPipe) id: string) {
    const f = await this.prisma.fileObject.findUniqueOrThrow({ where: { id } });
    if (!f.key.startsWith('product/')) throw forbidden('Not public');
    return { url: await getSignedUrl(this.s3, new GetObjectCommand({ Bucket: f.bucket, Key: f.key }), { expiresIn: 3600 }) };
  }
}
