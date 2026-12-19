import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';

/** Maps Prisma / Postgres errors to clean HTTP responses. */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly log = new Logger('Exceptions');
  catch(exception: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse();
    if (exception instanceof HttpException) {
      const body = exception.getResponse();
      return res.status(exception.getStatus()).json(typeof body === 'string' ? { statusCode: exception.getStatus(), message: body } : body);
    }
    if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      if (exception.code === 'P2002')
        return res.status(409).json({ statusCode: 409, code: 'DUPLICATE', message: `Duplicate value for ${(exception.meta?.target as string[] | undefined)?.join(', ') ?? 'unique field'}` });
      if (exception.code === 'P2025') return res.status(404).json({ statusCode: 404, code: 'NOT_FOUND', message: 'Record not found' });
      if (exception.code === 'P2003') return res.status(409).json({ statusCode: 409, code: 'FK_VIOLATION', message: 'Referenced record does not exist or is in use' });
    }
    const msg = (exception as Error)?.message ?? '';
    if (/append-only|immutable|unbalanced|check constraint|violates check/i.test(msg)) {
      this.log.warn(msg);
      return res.status(422).json({ statusCode: 422, code: 'INTEGRITY_VIOLATION', message: msg.split('\n').pop() });
    }
    this.log.error(exception);
    return res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({ statusCode: 500, message: 'Internal server error' });
  }
}
