import { useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';

/**
 * The record open in a list page's drawer, kept in the URL as `?open=<id>` so links (e.g. from a
 * notification) can open it directly and back/forward restore it.
 */
export function useOpenParam(name = 'open') {
  const [sp, setSp] = useSearchParams();
  const id = sp.get(name);
  const setId = useCallback(
    (next: string | null) =>
      setSp(
        (prev) => {
          const p = new URLSearchParams(prev);
          if (next) p.set(name, next);
          else p.delete(name);
          return p;
        },
        { replace: true },
      ),
    [name, setSp],
  );
  return [id, setId] as const;
}
