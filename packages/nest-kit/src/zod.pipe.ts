import { Injectable, type PipeTransform } from '@nestjs/common';
import { ValidationError } from '@ellie/core';
import type { z } from 'zod';

/**
 * Validates input with the SAME Zod schema the frontend uses (from a module's contracts/).
 * Usage: `@Body(new ZodPipe(CreateProductInput)) input: CreateProductInput`
 */
@Injectable()
export class ZodPipe<S extends z.ZodType> implements PipeTransform<unknown, z.infer<S>> {
  constructor(private readonly schema: S) {}

  transform(value: unknown): z.infer<S> {
    const result = this.schema.safeParse(value);
    if (!result.success) {
      throw new ValidationError('Invalid input', {
        issues: result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }
    return result.data;
  }
}
