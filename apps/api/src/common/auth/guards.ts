import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { AuthUser, IS_PUBLIC, PERMS } from './decorators';
import { forbidden } from '../errors';
import { PermissionCache } from './permission-cache.service';

/** Global guard: verifies the bearer JWT, hydrates permissions, enforces @RequirePermissions. */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly perms: PermissionCache,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest();
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [ctx.getHandler(), ctx.getClass()]);
    const header: string | undefined = req.headers.authorization;
    const token = header?.startsWith('Bearer ') ? header.slice(7) : undefined;

    if (token) {
      try {
        const payload = await this.jwt.verifyAsync<{ sub: string; email: string; typ: string }>(token, {
          secret: this.config.getOrThrow('JWT_ACCESS_SECRET'),
        });
        if (payload.typ !== 'access') throw new Error('wrong token type');
        const ctxUser = await this.perms.forUser(payload.sub);
        if (!ctxUser) throw new Error('inactive user');
        req.user = ctxUser satisfies AuthUser;
      } catch {
        if (!isPublic) throw new UnauthorizedException({ code: 'INVALID_TOKEN', message: 'Invalid or expired token' });
      }
    }
    if (isPublic) return true;
    if (!req.user) throw new UnauthorizedException({ code: 'UNAUTHENTICATED', message: 'Authentication required' });

    const required = this.reflector.getAllAndOverride<string[]>(PERMS, [ctx.getHandler(), ctx.getClass()]) ?? [];
    const missing = required.filter((p) => !(req.user as AuthUser).permissions.has(p));
    if (missing.length) throw forbidden(`Missing permission: ${missing.join(', ')}`);
    return true;
  }
}
