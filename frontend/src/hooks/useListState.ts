import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { SortingState } from '@tanstack/react-table';

/**
 * List page state (page, page size, search, sort, array filters) kept in the URL,
 * so back/forward and shared links restore the same view.
 */
export function useListState<F extends string>(opts: { defaultSort?: string; defaultPageSize?: number; filterKeys?: readonly F[] } = {}) {
  const [sp, setSp] = useSearchParams();
  const { defaultSort = 'name:asc', defaultPageSize = 20, filterKeys = [] as readonly F[] } = opts;

  const page = Math.max(0, Number(sp.get('page') ?? 0) || 0);
  const pageSize = Number(sp.get('pageSize') ?? defaultPageSize) || defaultPageSize;
  const search = sp.get('q') ?? '';
  const sort = sp.get('sort') ?? defaultSort;
  const filtersKey = filterKeys.map((k) => sp.get(k) ?? '').join('|');
  const filters = useMemo(
    () => Object.fromEntries(filterKeys.map((k) => [k, (sp.get(k) ?? '').split(',').filter(Boolean)])) as Record<F, string[]>,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [filtersKey],
  );

  const update = useCallback(
    (patch: Record<string, string | number | string[] | null>, resetPage = true) => {
      setSp(
        (prev) => {
          const next = new URLSearchParams(prev);
          for (const [k, v] of Object.entries(patch)) {
            const val = Array.isArray(v) ? v.join(',') : v === null ? '' : String(v);
            if (val === '') next.delete(k);
            else next.set(k, val);
          }
          if (resetPage && !('page' in patch)) next.delete('page');
          return next;
        },
        { replace: true },
      );
    },
    [setSp],
  );

  const sorting: SortingState = useMemo(() => {
    const [id, dir] = sort.split(':');
    return id ? [{ id, desc: dir === 'desc' }] : [];
  }, [sort]);

  return {
    page,
    pageSize,
    search,
    sort,
    sorting,
    filters,
    setPage: (p: number) => update({ page: p || null }, false),
    setPageSize: (n: number) => update({ pageSize: n === defaultPageSize ? null : n }),
    setSearch: (q: string) => update({ q }),
    setSorting: (s: SortingState) => update({ sort: s[0] ? `${s[0].id}:${s[0].desc ? 'desc' : 'asc'}` : null }),
    setFilters: (f: Partial<Record<F, string[]>>) => update(f as Record<string, string[]>),
    clearFilters: () => update(Object.fromEntries(filterKeys.map((k) => [k, null]))),
    /** Filters and search in one URL update (two separate updates would race: the second starts from the stale URL). */
    clearAll: () => update({ ...Object.fromEntries(filterKeys.map((k) => [k, null])), q: null }),
  };
}
