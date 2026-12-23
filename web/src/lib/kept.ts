/** What someone is typing in a sheet, kept while the app is open: closing the sheet or changing screen does not lose it. */
import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo, useSyncExternalStore } from "react";

interface Store { values: Map<string, unknown>; tell: Set<() => void> }
const stores = new WeakMap<QueryClient, Store>(); // one per open app

/** `empty` must be a constant: it is what an untouched key gives back. */
export function useKept<T>(key: (string | number)[], empty: T) {
  const qc = useQueryClient(), id = JSON.stringify(key);
  const store = stores.get(qc) ?? { values: new Map(), tell: new Set() };
  stores.set(qc, store);
  const now = useCallback(() => (store.values.has(id) ? store.values.get(id) as T : empty), [store, id, empty]);
  const value = useSyncExternalStore(useCallback((f) => { store.tell.add(f); return () => { store.tell.delete(f); }; }, [store]), now);
  const set = useCallback((change: (old: T) => T) => { store.values.set(id, change(now())); store.tell.forEach((f) => f()); }, [store, id, now]);
  return useMemo(() => ({ value, now, set }), [value, now, set]);
}
