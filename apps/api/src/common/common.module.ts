import { Global, Module } from '@nestjs/common';
import { PrismaService } from './prisma.service';
import { SequenceService } from './sequence.service';
import { AuditService } from './audit.service';
import { PermissionCache } from './auth/permission-cache.service';
import { CacheService } from './cache.service';

@Global()
@Module({
  providers: [PrismaService, SequenceService, AuditService, PermissionCache, CacheService],
  exports: [PrismaService, SequenceService, AuditService, PermissionCache, CacheService],
})
export class CommonModule {}
