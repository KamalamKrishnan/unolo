import type { AttendanceOverviewDTO } from '@fieldops/shared';
import { prisma } from '../../db.js';
import type { AuthContext } from '../../middleware/auth.js';
import { addDays, localDateKey } from '../../utils/dates.js';
import { companyTz, computeDay, employeeFilter, employeeRef, loadCalendar } from './engine.js';

/** Most employees the overview computes in one request. */
export const OVERVIEW_EMPLOYEE_LIMIT = 2000;

export async function overview(auth: AuthContext, q: { days: number; teamId: string[] }): Promise<AttendanceOverviewDTO> {
  const today = localDateKey(new Date(), await companyTz(auth.companyId));
  const from = addDays(today, -(q.days - 1));
  const where = employeeFilter(auth, { teamId: q.teamId });
  const [count, cal] = await Promise.all([prisma.employee.count({ where }), loadCalendar(auth.companyId, where, from, today, { skip: 0, take: OVERVIEW_EMPLOYEE_LIMIT })]);

  const totals = { employees: count, punchedIn: 0, punchedOut: 0, notMarked: 0, offDuty: 0 };
  const offDuty: AttendanceOverviewDTO['offDuty'] = [];
  const liveStatus: AttendanceOverviewDTO['liveStatus'] = [];
  const series = cal.days.map((date) => ({ date, present: 0, absent: 0, weeklyOff: 0, holiday: 0, avgHours: 0, workedMin: 0, workedN: 0 }));

  for (const e of cal.employees) {
    const ref = employeeRef(e);
    const team = e.team?.name ?? null;
    cal.days.forEach((date, i) => {
      const r = computeDay(cal, e, date);
      const s = series[i]!;
      if (r.status === 'P' || r.status === 'HD') s.present++;
      else if (r.status === 'A') s.absent++;
      else if (r.status === 'WO') s.weeklyOff++;
      else if (r.status === 'PH') s.holiday++;
      if (r.workedMinutes > 0) {
        s.workedMin += r.workedMinutes;
        s.workedN++;
      }
      if (date !== today) return;
      const state = r.openIn ? 'in' : r.lastPunchType === 'OUT' ? 'out' : 'none';
      if (state === 'in') totals.punchedIn++;
      else if (state === 'out') totals.punchedOut++;
      if (state === 'none' && (r.status === 'WO' || r.status === 'PH' || r.status === 'L')) {
        totals.offDuty++;
        offDuty.push({ employee: ref, team, reason: r.status === 'WO' ? 'Weekly Off' : r.status === 'PH' ? 'Public Holiday' : 'On Leave' });
      } else if (state === 'none' && (r.status === 'NR' || r.status === 'A')) totals.notMarked++;
      liveStatus.push({ employee: ref, team, state, firstIn: r.firstIn, lastOut: r.lastOut, lastAddress: r.lastAddress });
    });
  }

  return {
    today,
    totals,
    offDuty,
    liveStatus,
    series: series.map(({ workedMin, workedN, ...s }) => ({ ...s, avgHours: workedN ? Math.round((workedMin / workedN / 60) * 10) / 10 : 0 })),
  };
}
