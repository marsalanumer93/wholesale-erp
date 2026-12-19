import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, Min } from 'class-validator';

export class PageQuery {
  @ApiPropertyOptional({ default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1)
  page: number = 1;
  @ApiPropertyOptional({ default: 25 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(500)
  pageSize: number = 25;
  @ApiPropertyOptional() @IsOptional() @IsString()
  search?: string;
  @ApiPropertyOptional() @IsOptional() @IsString()
  sort?: string; // "field" or "-field"
}

/** Robust to un-transformed query objects (intersection types skip class-transformer). */
const norm = (q: PageQuery) => {
  const page = Math.max(1, Number(q.page) || 1);
  const pageSize = Math.min(500, Math.max(1, Number(q.pageSize) || 25));
  return { page, pageSize };
};
export const pageArgs = (q: PageQuery) => { const n = norm(q); return { skip: (n.page - 1) * n.pageSize, take: n.pageSize }; };

export const orderBy = (q: PageQuery, allowed: string[], fallback: Record<string, 'asc' | 'desc'>) => {
  if (!q.sort) return fallback;
  const desc = q.sort.startsWith('-');
  const field = desc ? q.sort.slice(1) : q.sort;
  return allowed.includes(field) ? { [field]: desc ? 'desc' : 'asc' } : fallback;
};

export interface Page<T> { data: T[]; total: number; page: number; pageSize: number }
export const paged = <T>(data: T[], total: number, q: PageQuery): Page<T> => ({ data, total, ...norm(q) });
