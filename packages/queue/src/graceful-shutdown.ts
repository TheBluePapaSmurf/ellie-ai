export interface ShutdownLogger {
  info(obj: object, msg?: string): void;
  error(obj: object, msg?: string): void;
}

type Closer = { name: string; close: () => Promise<unknown> };

/**
 * Coordinates shutdown on SIGTERM/SIGINT (Cloud Run sends SIGTERM, then SIGKILL after the grace
 * period). Resources close in reverse registration order: stop taking new work first, then close
 * connections. Workers given to `register` finish their active jobs before `close()` resolves.
 */
export class GracefulShutdown {
  private readonly closers: Closer[] = [];
  private shuttingDown = false;

  constructor(
    private readonly logger: ShutdownLogger,
    private readonly timeoutMs = 25_000,
  ) {}

  register(name: string, close: () => Promise<unknown>): this {
    this.closers.push({ name, close });
    return this;
  }

  get isShuttingDown(): boolean {
    return this.shuttingDown;
  }

  listen(signals: NodeJS.Signals[] = ['SIGTERM', 'SIGINT']): void {
    for (const signal of signals) {
      process.once(signal, () => {
        void this.shutdown(signal).then((code) => process.exit(code));
      });
    }
  }

  async shutdown(reason: string): Promise<number> {
    if (this.shuttingDown) return 0;
    this.shuttingDown = true;
    this.logger.info({ reason }, 'shutdown started');

    const timeout = new Promise<'timeout'>((resolve) =>
      setTimeout(() => resolve('timeout'), this.timeoutMs).unref(),
    );
    let exitCode = 0;
    for (const closer of [...this.closers].reverse()) {
      try {
        const outcome = await Promise.race([closer.close().then(() => 'ok' as const), timeout]);
        if (outcome === 'timeout') {
          this.logger.error({ resource: closer.name }, 'shutdown timed out');
          return 1;
        }
        this.logger.info({ resource: closer.name }, 'closed');
      } catch (error) {
        exitCode = 1;
        this.logger.error({ resource: closer.name, err: error }, 'close failed');
      }
    }
    this.logger.info({}, 'shutdown complete');
    return exitCode;
  }
}
