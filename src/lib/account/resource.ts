import { accountRequest, AccountRequestError, SESSION_EXPIRED_MESSAGE } from "./client";
export type AccountResourceState<T> = { url: string; data: T | null; error: unknown; loading: boolean };
export const emptyResource = <T>(url: string): AccountResourceState<T> => ({ url, data: null, error: null, loading: true });

// Own each request and discard late responses, even if an integration ignores
// AbortSignal. No account payload is cached across components or sessions.
export function createAccountResource<T>(publish: (state: AccountResourceState<T>) => void, request = accountRequest<T>) {
  let generation = 0;
  let active: AbortController | null = null;
  let disposed = false;
  let url = "";
  return {
    async load(nextUrl: string) {
      if (disposed) return;
      active?.abort(); active = new AbortController(); url = nextUrl;
      const sequence = ++generation;
      publish(emptyResource<T>(url));
      try {
        const data = await request(url, { signal: active.signal });
        if (!disposed && sequence === generation) publish({ url, data, error: null, loading: false });
      } catch (error) {
        if (!disposed && sequence === generation) publish({ url, data: null, error, loading: false });
      }
    },
    expire() {
      if (disposed) return;
      ++generation; active?.abort();
      publish({ url, data: null, error: new AccountRequestError(SESSION_EXPIRED_MESSAGE, 401), loading: false });
    },
    dispose() { disposed = true; ++generation; active?.abort(); },
  };
}
