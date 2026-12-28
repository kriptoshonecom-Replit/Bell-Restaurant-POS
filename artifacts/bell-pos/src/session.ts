import { setAuthTokenGetter } from '@workspace/api-client-react';

// The sign-in token lives only in memory: locking or reloading the terminal drops it.
let token: string | null = null;
setAuthTokenGetter(() => token);
export const setToken = (next: string | null) => { token = next; };

export const errorText = (error: unknown, fallback = 'That did not work. Try again.') =>
  (error as { data?: { error?: string } })?.data?.error ?? fallback;

export const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;
