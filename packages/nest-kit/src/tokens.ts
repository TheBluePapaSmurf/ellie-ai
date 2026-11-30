/**
 * DI tokens for infrastructure. Modules inject ports by token (`@Inject(STORAGE)`), never concrete
 * classes, so adapters can be swapped (GCS ↔ in-memory, real ↔ fake providers) without code changes.
 */
export const DB = Symbol('DB');
export const STORAGE = Symbol('STORAGE');
export const LOGGER = Symbol('LOGGER');
export const CLOCK = Symbol('CLOCK');
