import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown } from 'lucide-react';
import type { OrgChartDTO, OrgChartNode } from '@fieldops/shared';
import { Avatar, Button, Card, CardSkeleton, EmptyState, ErrorState, SearchInput, Tag } from '@/components/ui';
import { Toolbar } from '@/components/attendance';
import { api } from '@/services/api';

interface TreeNode extends OrgChartNode {
  children: TreeNode[];
  /** Everyone below this node. */
  total: number;
}

function buildTree(nodes: OrgChartNode[]) {
  const byId = new Map<string, TreeNode>(nodes.map((n) => [n.id, { ...n, children: [], total: 0 }]));
  const roots: TreeNode[] = [];
  for (const n of byId.values()) (n.parentId && byId.get(n.parentId) ? byId.get(n.parentId)!.children : roots).push(n);
  const sort = (list: TreeNode[]) => {
    list.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'admin' ? -1 : 1));
    for (const n of list) {
      sort(n.children);
      n.total = n.children.reduce((t, c) => t + 1 + c.total, 0);
    }
  };
  sort(roots);
  return { roots, byId };
}

/** Organization → Hierarchy: who reports to whom (admins by "reports to", employees by reporting manager). */
export default function HierarchyPage() {
  const q = useQuery({ queryKey: ['org', 'hierarchy'], queryFn: ({ signal }) => api.get<OrgChartDTO>('/organization/hierarchy', signal) });
  const [search, setSearch] = useState('');
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const tree = useMemo(() => buildTree(q.data?.nodes ?? []), [q.data]);

  // While searching, show matches and the path down to them.
  const visible = useMemo(() => {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return null;
    const keep = new Set<string>();
    for (const n of tree.byId.values()) {
      const text = `${n.name} ${n.sub ?? ''} ${n.designation ?? ''} ${n.team ?? ''}`.toLowerCase();
      if (!words.every((w) => text.includes(w))) continue;
      for (let p: TreeNode | undefined = n; p && !keep.has(p.id); p = p.parentId ? tree.byId.get(p.parentId) : undefined) keep.add(p.id);
    }
    return keep;
  }, [search, tree]);

  const toggle = (id: string) =>
    setCollapsed((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const render = (list: TreeNode[], level: number): JSX.Element[] =>
    list
      .filter((n) => !visible || visible.has(n.id))
      .map((n) => {
        const open = visible ? true : !collapsed.has(n.id);
        const hasKids = n.children.length > 0;
        return (
          <li key={n.id} role="treeitem" aria-level={level} aria-expanded={hasKids ? open : undefined} aria-selected={false}>
            <div className="flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-gray-50" style={{ paddingLeft: `${(level - 1) * 24 + 8}px` }}>
              {hasKids ? (
                <button type="button" onClick={() => toggle(n.id)} aria-label={`${open ? 'Collapse' : 'Expand'} ${n.name}`} className="rounded p-0.5 text-ink-muted hover:bg-gray-100" disabled={!!visible}>
                  {open ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
                </button>
              ) : (
                <span className="w-5" aria-hidden />
              )}
              <Avatar name={n.name} size="sm" />
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium">
                  {n.name} {n.kind === 'employee' && n.sub && <span className="font-normal text-ink-muted">({n.sub})</span>}
                </span>
                <span className="block truncate text-xs text-ink-muted">{[n.designation, n.team].filter(Boolean).join(' · ') || '—'}</span>
              </span>
              {n.kind === 'admin' && <Tag>{n.sub ?? 'Admin'}</Tag>}
              {hasKids && (
                <span className="ml-auto whitespace-nowrap text-xs tabular-nums text-ink-muted">
                  {n.children.length} direct · {n.total} total
                </span>
              )}
            </div>
            {hasKids && open && <ul role="group">{render(n.children, level + 1)}</ul>}
          </li>
        );
      });

  let body;
  if (q.error && !q.data) body = <ErrorState onRetry={() => void q.refetch()} description={q.error.message} />;
  else if (!q.data) body = <CardSkeleton height={320} />;
  else if (!tree.roots.length) body = <EmptyState title="No one yet" description="Add admins and employees to see who reports to whom." />;
  else {
    const items = render(tree.roots, 1);
    body = items.length ? (
      <ul role="tree" aria-label="Organization hierarchy" className="flex flex-col py-2">
        {items}
      </ul>
    ) : (
      <EmptyState title="No one matches" description="Try another search." />
    );
  }

  return (
    <>
      <Toolbar title="Hierarchy" count={q.data?.nodes.length}>
        <SearchInput value={search} onChange={setSearch} placeholder="Search Here.." label="Search people by name, ID, designation or team" className="w-full sm:w-64" />
        <Button variant="outline" leftIcon={<ChevronsUpDown />} onClick={() => setCollapsed(new Set())} disabled={!!visible}>
          Expand all
        </Button>
        <Button variant="outline" leftIcon={<ChevronsDownUp />} onClick={() => setCollapsed(new Set([...tree.byId.values()].filter((n) => n.children.length).map((n) => n.id)))} disabled={!!visible}>
          Collapse all
        </Button>
      </Toolbar>
      <Card className="overflow-x-auto px-2">{body}</Card>
    </>
  );
}
