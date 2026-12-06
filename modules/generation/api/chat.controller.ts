import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { CurrentUser, RateLimit, ZodPipe, type RequestUser } from '@ellie/nest-kit';
import type { ChatScript } from '@ellie/mod-prompt-engine/contracts';
import { PlanChatInput } from '../contracts';
import { ChatPlanningService } from './chat-planning.service';

@Controller('chats')
export class ChatController {
  constructor(private readonly planning: ChatPlanningService) {}

  /** Step 1: the AI writes the conversation. Free, so limited per user to keep text-model costs bounded. */
  @Post('plan')
  @HttpCode(200)
  @RateLimit({ name: 'chat:plan', limit: 20, windowSeconds: 60 })
  plan(@CurrentUser() user: RequestUser, @Body(new ZodPipe(PlanChatInput)) input: PlanChatInput): Promise<ChatScript> {
    return this.planning.plan(user.id, input);
  }
}
