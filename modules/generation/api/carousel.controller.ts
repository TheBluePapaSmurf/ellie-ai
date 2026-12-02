import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { CurrentUser, RateLimit, ZodPipe, type RequestUser } from '@ellie/nest-kit';
import type { CarouselPlan } from '@ellie/mod-prompt-engine/contracts';
import { PlanCarouselInput } from '../contracts';
import { CarouselPlanningService } from './carousel-planning.service';

@Controller('carousels')
export class CarouselController {
  constructor(private readonly planning: CarouselPlanningService) {}

  /** Step 1: the AI writes the plan. Free, so limited per user to keep text-model costs bounded. */
  @Post('plan')
  @HttpCode(200)
  @RateLimit({ name: 'carousel:plan', limit: 20, windowSeconds: 60 })
  plan(@CurrentUser() user: RequestUser, @Body(new ZodPipe(PlanCarouselInput)) input: PlanCarouselInput): Promise<CarouselPlan> {
    return this.planning.plan(user.id, input);
  }
}
