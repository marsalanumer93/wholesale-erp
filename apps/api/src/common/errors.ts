import { ConflictException, NotFoundException, UnprocessableEntityException, ForbiddenException } from '@nestjs/common';

/** Business rule violation → HTTP 422 with a stable machine-readable code. */
export class BusinessRuleError extends UnprocessableEntityException {
  constructor(public readonly code: string, message: string, details?: Record<string, unknown>) {
    super({ statusCode: 422, error: 'BusinessRuleViolation', code, message, details });
  }
}

export class InvalidStateError extends ConflictException {
  constructor(entity: string, current: string, action: string) {
    super({ statusCode: 409, error: 'InvalidState', code: 'INVALID_STATE', message: `Cannot ${action} a ${entity} in status ${current}` });
  }
}

export const notFound = (entity: string, id?: string) =>
  new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: `${entity}${id ? ` ${id}` : ''} not found` });

export const forbidden = (message: string) => new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message });

export function assertState<T extends string>(entity: string, current: T, allowed: readonly T[], action: string) {
  if (!allowed.includes(current)) throw new InvalidStateError(entity, current, action);
}
