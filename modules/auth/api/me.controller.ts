import { Controller, Get } from '@nestjs/common';
import { CurrentUser, type RequestUser } from '@ellie/nest-kit';
import type { SessionUser } from '../contracts';

@Controller('me')
export class MeController {
  /** Current user. The session is already resolved by the global SessionGuard — no extra query. */
  @Get()
  me(@CurrentUser() user: RequestUser): SessionUser {
    return { id: user.id, name: user.name, email: user.email, image: null, role: user.role };
  }
}
