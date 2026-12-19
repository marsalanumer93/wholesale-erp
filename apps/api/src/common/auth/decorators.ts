import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import { PermissionKey } from './permissions';

export const IS_PUBLIC = 'isPublic';
export const PERMS = 'permissions';
export const Public = () => SetMetadata(IS_PUBLIC, true);
/** Require ALL listed permissions. */
export const RequirePermissions = (...perms: PermissionKey[]) => SetMetadata(PERMS, perms);

export interface AuthUser {
  id: string;
  email: string;
  type: 'EMPLOYEE' | 'CUSTOMER';
  customerId: string | null;
  employeeId: string | null;
  roles: string[];
  permissions: Set<string>;
}

export const CurrentUser = createParamDecorator((_d: unknown, ctx: ExecutionContext): AuthUser => ctx.switchToHttp().getRequest().user);
export const ClientIp = createParamDecorator((_d: unknown, ctx: ExecutionContext): string | undefined => {
  const req = ctx.switchToHttp().getRequest();
  return (req.headers['x-forwarded-for'] as string | undefined)?.split(',')[0]?.trim() ?? req.ip;
});
export const can = (u: AuthUser | undefined, p: PermissionKey) => !!u?.permissions.has(p);
