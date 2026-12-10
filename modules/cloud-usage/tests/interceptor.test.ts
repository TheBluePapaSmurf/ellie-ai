import type { CallHandler, ExecutionContext } from '@nestjs/common';
import { lastValueFrom, of } from 'rxjs';
import { describe, expect, it } from 'vitest';
import { ComputeTimeInterceptor } from '../api/cloud-usage-api.module';
import type { CloudMeter, CloudService } from '../contracts';

const context = (user: { id: string } | undefined, contentType = 'application/json') =>
  ({
    getType: () => 'http',
    switchToHttp: () => ({ getRequest: () => ({ user }), getResponse: () => ({ getHeader: () => contentType }) }),
  }) as unknown as ExecutionContext;
const handler: CallHandler = { handle: () => of('ok') };

describe('API compute time', () => {
  it('adds a signed-in request’s time to its user; anonymous requests and event streams are not counted', async () => {
    const recorded: [CloudService, string, number][] = [];
    const meter: CloudMeter = { addCompute: (service, userId, ms) => void recorded.push([service, userId, ms]) };
    const interceptor = new ComputeTimeInterceptor(meter);
    await lastValueFrom(interceptor.intercept(context({ id: 'u-1' }), handler));
    await lastValueFrom(interceptor.intercept(context(undefined), handler));
    await lastValueFrom(interceptor.intercept(context({ id: 'u-1' }, 'text/event-stream'), handler));
    expect(recorded).toHaveLength(1);
    expect(recorded[0]![0]).toBe('api');
    expect(recorded[0]![1]).toBe('u-1');
    expect(recorded[0]![2]).toBeGreaterThanOrEqual(0);
  });
});
