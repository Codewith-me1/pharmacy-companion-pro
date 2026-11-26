import { useEffect, useState } from "react";

// The value, but only after it has stopped changing for `delayMs`. Search boxes query with this
// instead of the raw input so typing "paracetamol" sends one request, not eleven.
export function useDebouncedValue<T>(value: T, delayMs = 250): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}
