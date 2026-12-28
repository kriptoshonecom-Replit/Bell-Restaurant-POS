import { useEffect, useState } from 'react';
import { setAuthTokenGetter } from '@workspace/api-client-react';

// Kept for the life of the browser tab, so a reload stays on the same page. Scoped by
// path so the kitchen display and the terminal never share a sign-in.
const key = (name: string) => `bell:${window.location.pathname}:${name}`;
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

export const errorText = (error: unknown, fallback = 'That did not work. Try again.') =>
  (error as { data?: { error?: string } })?.data?.error ?? fallback;

export const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;
