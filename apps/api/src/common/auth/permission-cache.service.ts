import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { AuthUser } from './decorators';

/**
 * Resolves a user's roles+permissions. Cached in-process for 30s so a role
 * change takes effect quickly without a DB hit on every request. (Swap for
 * Redis when running multiple API replicas — see RedisCache.)
 */
@Injectable()
export class PermissionCache {
  private cache = new Map<string, { at: number; user: AuthUser }>();
  private ttlMs = 30_000;
  constructor(private readonly prisma: PrismaService) {}

  invalidate(userId?: string) {
    if (userId) this.cache.delete(userId);
    else this.cache.clear();
  }

  async forUser(userId: string): Promise<AuthUser | null> {
    const hit = this.cache.get(userId);
    if (hit && Date.now() - hit.at < this.ttlMs) return hit.user;
    const u = await this.prisma.user.findFirst({
      where: { id: userId, deletedAt: null, status: 'ACTIVE' },
      include: { employee: true, customer: true, roles: { include: { role: { include: { permissions: { include: { permission: true } } } } } } },
    });
    if (!u) return null;
    if (u.type === 'CUSTOMER' && u.customer?.status !== 'ACTIVE') {
      // Pending/on-hold customers can log in but get no shopping permissions.
    }
    const permissions = new Set<string>();
    for (const ur of u.roles) for (const rp of ur.role.permissions) permissions.add(rp.permission.key);
    if (u.type === 'CUSTOMER' && u.customer?.status !== 'ACTIVE') permissions.delete('store.shop');
    const user: AuthUser = {
      id: u.id, email: u.email, type: u.type, customerId: u.customerId, employeeId: u.employee?.id ?? null,
      roles: u.roles.map((r) => r.role.key), permissions,
    };
    this.cache.set(userId, { at: Date.now(), user });
    return user;
  }
}
