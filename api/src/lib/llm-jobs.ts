import { entitlements, type EntitlementsEngine } from './entitlements';
import { getProvider, isProviderConfigured, type LLMProvider } from './llm';
import type { ProviderAccessOptions } from './llm';

export interface LlmJobDeps {
  engine: EntitlementsEngine;
  providerForUser: (userId: string, access: ProviderAccessOptions) => LLMProvider;
  isConfigured: (byok: boolean) => boolean;
}

export const defaultLlmJobDeps: LlmJobDeps = {
  engine: entitlements,
  providerForUser: getProvider,
  isConfigured: isProviderConfigured,
};

/** True when this account has an LLM and its plan has requests left. */
export function canRunLlmJob(userId: string, deps: LlmJobDeps = defaultLlmJobDeps): boolean {
  const { byok } = deps.engine.resolveEntitlements(userId);
  return deps.isConfigured(byok) && deps.engine.checkLimit(userId, 'llmRequestsPerMonth').allowed;
}

const MAX_CONCURRENT = 3;

interface JobRow {
  userId: string;
  id: string;
}

export interface JobQueueOptions<T extends JobRow> {
  name: string;
  /** The oldest pending rows, `limit` at most. */
  pending: (limit: number) => T[];
  run: (row: T) => Promise<void>;
  fail: (row: T) => void;
  /** Puts back the rows that a restart stopped. */
  resetStale: () => void;
}

/** An in-process queue over rows that hold their own status, so that a restart loses no job. */
export function createJobQueue<T extends JobRow>(options: JobQueueOptions<T>) {
  const running = new Set<string>();
  let started = false;
  const keyOf = (row: T) => JSON.stringify([row.userId, row.id]);

  async function runJob(row: T): Promise<void> {
    try {
      await options.run(row);
    } catch (error) {
      console.error(`[${options.name}] ${row.id} failed:`, error);
      options.fail(row);
    }
  }

  function pump(): void {
    if (!started) return;
    while (running.size < MAX_CONCURRENT) {
      const row = options.pending(MAX_CONCURRENT + 1).find((r) => !running.has(keyOf(r)));
      if (!row) return;
      const key = keyOf(row);
      running.add(key);
      void runJob(row)
        .finally(() => {
          running.delete(key);
          pump();
        })
        .catch((error) => console.error(`[${options.name}] queue failed:`, error));
    }
  }

  return {
    pump,
    /** Call it in the API process only. */
    start(): void {
      if (started) return;
      started = true;
      try {
        options.resetStale();
        pump();
      } catch (error) {
        // The API must start with a data folder that it cannot use, so that /health can report it.
        console.error(`[${options.name}] queue start failed:`, error);
      }
    },
  };
}
