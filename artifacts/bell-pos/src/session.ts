import { useEffect, useState } from 'react';
import { setAuthTokenGetter } from '@workspace/api-client-react';

// Kept for the life of the browser tab, so a reload stays on the same page. Scoped by
// path so the kitchen display and the terminal never share a sign-in.
const webSessionPath = () => {
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  return path === '/order' || path === '/account';
};
const key = (name: string) => webSessionPath() && (name === 'token' || name === 'signedIn')
  ? `bell:web:${name}`
  : `bell:${window.location.pathname}:${name}`;
const read = <T>(name: string, fallback: T): T => {
  const stored = sessionStorage.getItem(key(name));
  return stored === null ? fallback : JSON.parse(stored) as T;
};
const write = (name: string, value: unknown) => sessionStorage.setItem(key(name), JSON.stringify(value));

/** useState that survives a reload. */
export function useKept<T>(name: string, initial: T) {
  const [value, setValue] = useState<T>(() => read(name, initial));
  useEffect(() => { write(name, value); }, [name, value]);
  return [value, setValue] as const;
}

// Locking or signing out drops the sign-in token.
let token = read<string | null>('token', null);
setAuthTokenGetter(() => token);
export const setToken = (next: string | null) => { token = next; write('token', next); };
export const getToken = () => token;

export const errorText = (error: unknown, fallback = 'That did not work. Try again.') => {
  const { data, status } = (error ?? {}) as { data?: { error?: string }; status?: number };
  if (data?.error) return data.error;
  console.warn('Request failed', status ?? 'no response', String(error));
  // No answer at all, or only a gateway page: the request never got through to Bell.
  return !status || status >= 500 ? 'Can’t reach the server. Reload the page, then try again.' : fallback;
};

export const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;
