import { Inject, Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { ForbiddenError } from '@ellie/core';
import type { RequestUser } from '@ellie/nest-kit';
import { EXTENSION_ACCESS_POLICY, type ExtensionAccessPolicy } from '../contracts';

/** Extension routes for the signed-in web app: only users the ExtensionAccessPolicy allows (403 otherwise). */
@Injectable()
export class ExtensionUserGuard implements CanActivate {
  constructor(@Inject(EXTENSION_ACCESS_POLICY) private readonly policy: ExtensionAccessPolicy) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const user = context.switchToHttp().getRequest<{ user?: RequestUser }>().user;
    if (!user || !(await this.policy.allows(user))) throw new ForbiddenError('The Chrome extension is available on a custom plan');
    return true;
  }
}
