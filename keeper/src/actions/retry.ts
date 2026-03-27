import { logger } from "../logger";

/**
 * Retry an async operation with exponential backoff.
 * @param fn        The async function to retry.
 * @param maxRetries Maximum number of attempts.
 * @param baseDelay Base delay in ms (doubles each retry).
 */
export async function retryWithBackoff(
  fn: () => Promise<void>,
  maxRetries: number = 3,
  baseDelay: number = 2000
): Promise<void> {
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      await fn();
      return;
    } catch (err) {
      if (attempt === maxRetries) throw err;

      const delay = baseDelay * Math.pow(2, attempt - 1);
      logger.warn(`Attempt ${attempt}/${maxRetries} failed, retrying in ${delay}ms`, {
        error: (err as Error).message,
      });
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
}
