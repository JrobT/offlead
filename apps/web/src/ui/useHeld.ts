import { useState } from 'react';

/**
 * Keeps the last value that was not null, for something that animates out after the state behind
 * it has gone (a dialog whose target is cleared as it closes, a note whose text is emptied as it
 * fades): it returns `value` while there is one, and the value from before it went otherwise.
 *
 * `key` says when the value is a new one (an id, the text); it is compared with `Object.is`, so
 * a value rebuilt on every render (an element, a fresh object) does not loop.
 */
export function useHeld<T>(value: T | null | undefined, key: unknown = value): T | null {
  const [held, setHeld] = useState<{ key: unknown; value: T | null }>({
    key,
    value: value ?? null,
  });
  if (value != null && !Object.is(held.key, key)) setHeld({ key, value });
  return value ?? held.value;
}
