import { Catch, HttpException, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common';
import { isAppError } from '@ellie/core';
import type { Logger } from '@ellie/observability';

interface HttpResponseLike {
  status(code: number): HttpResponseLike;
  setHeader(name: string, value: string): void;
  json(body: unknown): void;
}

/**
 * Single place where errors become HTTP responses. Domain code throws AppError subclasses;
 * unknown errors become a generic 500 without leaking internals.
 */
@Catch()
export class AppErrorFilter implements ExceptionFilter {
  constructor(private readonly logger: Logger) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<HttpResponseLike>();

    if (isAppError(exception)) {
      if (exception.status >= 500) this.logger.error({ err: exception }, exception.message);
      const retryAfter = exception.details?.retryAfterSeconds;
      if (exception.code === 'RATE_LIMITED' && typeof retryAfter === 'number') response.setHeader('Retry-After', String(retryAfter));
      response.status(exception.status).json({ error: exception.toJSON() });
      return;
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      response.status(status).json({ error: { code: 'HTTP_ERROR', message: exception.message } });
      return;
    }

    this.logger.error({ err: exception }, 'Unhandled error');
    response.status(500).json({ error: { code: 'INTERNAL', message: 'Something went wrong' } });
  }
}
