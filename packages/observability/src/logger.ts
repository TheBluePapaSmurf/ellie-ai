import { pino, type Logger, type LoggerOptions } from 'pino';

export type { Logger } from 'pino';

/** pino level → Google Cloud Logging severity, so logs are filterable by severity in GCP. */
const GCP_SEVERITY: Record<string, string> = {
  trace: 'DEBUG',
  debug: 'DEBUG',
  info: 'INFO',
  warn: 'WARNING',
  error: 'ERROR',
  fatal: 'CRITICAL',
};

export interface CreateLoggerOptions {
  service: string;
  level?: string;
  /** Human-readable output for local development. */
  pretty?: boolean;
}

export function createLogger({ service, level = 'info', pretty = false }: CreateLoggerOptions): Logger {
  const options: LoggerOptions = {
    level,
    base: { service },
    messageKey: 'message',
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: {
      level: (label) => ({ level: label, severity: GCP_SEVERITY[label] ?? 'DEFAULT' }),
    },
    redact: {
      paths: [
        'req.headers.authorization',
        'req.headers.cookie',
        '*.apiKey',
        '*.password',
        '*.secret',
        '*.token',
      ],
      censor: '[redacted]',
    },
  };

  if (pretty) {
    return pino({
      ...options,
      transport: { target: 'pino-pretty', options: { messageKey: 'message', colorize: true } },
    });
  }
  return pino(options);
}
