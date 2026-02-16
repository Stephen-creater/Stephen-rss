import { logger } from './logger.js';

export async function retry<T>(
  fn: () => Promise<T>,
  opts: { retries?: number; delayMs?: number; label?: string } = {},
): Promise<T> {
  const { retries = 3, delayMs = 1000, label = 'operation' } = opts;
  let lastError: unknown;

  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (attempt < retries) {
        const wait = delayMs * Math.pow(2, attempt - 1);
        logger.warn({ attempt, retries, wait, label }, `${label} failed, retrying...`);
        await new Promise((r) => setTimeout(r, wait));
      }
    }
  }

  throw lastError;
}
