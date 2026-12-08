/**
 * Organization → Hierarchy. Admin logins hang under their "reports to" admin; employees under their
 * reporting manager. A manager who is also an employee appears once, as the employee. Active records only.
 */
import type { OrgChartDTO, OrgChartNode } from '@fieldops/shared';
import { prisma } from '../../db.js';

export async function orgChart(companyId: string): Promise<OrgChartDTO> {
  const [users, employees] = await Promise.all([
    prisma.user.findMany({
      where: { companyId, deletedAt: null, active: true },
      select: { id: true, name: true, reportsToId: true, role: { select: { name: true } }, designation: { select: { name: true } } },
    }),
    prisma.employee.findMany({
      where: { companyId, deletedAt: null, active: true },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        internalId: true,
        userCode: true,
        userId: true,
        reportingManagerId: true,
        team: { select: { name: true } },
        designation: { select: { name: true } },
      },
    }),
  ]);
  // A user with an employee record is shown as that employee.
  const nodeOfUser = new Map<string, string>(users.map((u) => [u.id, `u:${u.id}`]));
  for (const e of employees) if (e.userId && nodeOfUser.has(e.userId)) nodeOfUser.set(e.userId, `e:${e.id}`);
  const employeeUsers = new Set(employees.map((e) => e.userId).filter(Boolean));

  const nodes: OrgChartNode[] = [
    ...users
      .filter((u) => !employeeUsers.has(u.id))
      .map((u) => ({ id: `u:${u.id}`, kind: 'admin' as const, name: u.name, sub: u.role.name, designation: u.designation?.name ?? null, team: null, parentId: u.reportsToId ? (nodeOfUser.get(u.reportsToId) ?? null) : null })),
    ...employees.map((e) => ({
      id: `e:${e.id}`,
      kind: 'employee' as const,
      name: `${e.firstName} ${e.lastName}`.trim(),
      sub: e.internalId ?? e.userCode,
      designation: e.designation?.name ?? null,
      team: e.team?.name ?? null,
      parentId: e.reportingManagerId ? (nodeOfUser.get(e.reportingManagerId) ?? null) : null,
    })),
  ];
  // Break reporting cycles (A → B → A) so the tree always has roots.
  const parent = new Map(nodes.map((n) => [n.id, n.parentId]));
  for (const n of nodes) {
    const seen = new Set<string>([n.id]);
    let p = n.parentId;
    while (p) {
      if (seen.has(p)) {
        n.parentId = null;
        parent.set(n.id, null);
        break;
      }
      seen.add(p);
      p = parent.get(p) ?? null;
    }
  }
  return { nodes };
}
