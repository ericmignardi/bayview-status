import { LOG_REDACT_CENSOR, LOG_REDACT_PATHS } from '@bayview/core';
import { pino, type DestinationStream, type Logger } from 'pino';

/** Worker logger with the shared secret-redaction paths. `destination` is for tests. */
export function createLogger(level: string, destination?: DestinationStream): Logger {
  const options = {
    name: 'worker',
    level,
    redact: { paths: [...LOG_REDACT_PATHS], censor: LOG_REDACT_CENSOR },
  };
  return destination ? pino(options, destination) : pino(options);
}
