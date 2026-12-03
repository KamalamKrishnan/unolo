/**
 * Synthetic data for the component gallery only. All names, phone numbers and coordinates
 * are generated — none come from the reference application or any real company.
 */
import type { LatLng } from '@/components/map';

const FIRST = ['Aarav', 'Diya', 'Kabir', 'Isha', 'Rohan', 'Ananya', 'Vikram', 'Sneha', 'Farhan', 'Lakshmi', 'Nikhil', 'Pooja', 'Siddharth', 'Tara', 'Yusuf', 'Kavya', 'Manish', 'Ritika', 'Gautam', 'Neha'];
const LAST = ['Rao', 'Menon', 'Kapoor', 'Das', 'Pillai', 'Joshi', 'Reddy', 'Bose', 'Khan', 'Shetty', 'Verma', 'Gill', 'Patel', 'Naidu', 'Sen'];
const TEAMS = ['North Zone', 'South Zone', 'East Zone', 'West Zone', 'Central'];
const DESIGNATIONS = ['Field Executive', 'Senior Field Executive', 'Area Lead'];
const MANAGERS = ['Meera Iyer', 'Rahul Bhatt', 'Sana Qureshi'];

/** Deterministic pseudo-random so screenshots are stable. */
function rng(seed: number) {
  let s = seed;
  return () => {
    s = (s * 9301 + 49297) % 233280;
    return s / 233280;
  };
}

export type AttendanceStatus = 'Punched In' | 'Punched Out' | 'Not Marked' | 'On Leave';

export interface SampleEmployee {
  id: string;
  name: string;
  email: string;
  employeeId: string;
  phone: string;
  team: string;
  designation: string;
  manager: string;
  joiningDate: string;
  status: AttendanceStatus;
  battery: number;
  position: LatLng;
}

export function makeEmployees(count = 37): SampleEmployee[] {
  const r = rng(42);
  return Array.from({ length: count }, (_, i) => {
    const first = FIRST[i % FIRST.length]!;
    const last = LAST[Math.floor(r() * LAST.length)]!;
    const statuses: AttendanceStatus[] = ['Punched In', 'Punched In', 'Punched In', 'Punched Out', 'Not Marked', 'On Leave'];
    const month = String(1 + Math.floor(r() * 12)).padStart(2, '0');
    const day = String(1 + Math.floor(r() * 28)).padStart(2, '0');
    return {
      id: `emp-${i + 1}`,
      name: `${first} ${last}`,
      email: `${first}.${last}`.toLowerCase() + '@example.com',
      employeeId: `EMP${String(1001 + i)}`,
      phone: `+91 90000 ${String(10000 + Math.floor(r() * 89999))}`,
      team: TEAMS[i % TEAMS.length]!,
      designation: DESIGNATIONS[Math.floor(r() * DESIGNATIONS.length)]!,
      manager: MANAGERS[i % MANAGERS.length]!,
      joiningDate: `${day}-${month}-202${4 + Math.floor(r() * 3)}`,
      status: statuses[Math.floor(r() * statuses.length)]!,
      battery: Math.round(10 + r() * 90),
      position: [12.9716 + (r() - 0.5) * 0.25, 77.5946 + (r() - 0.5) * 0.3],
    };
  });
}

export const WEEK_HOURS = [
  { day: 'Mon', hours: 7.6, target: 8 },
  { day: 'Tue', hours: 8.2, target: 8 },
  { day: 'Wed', hours: 6.9, target: 8 },
  { day: 'Thu', hours: 7.8, target: 8 },
  { day: 'Fri', hours: 8.4, target: 8 },
  { day: 'Sat', hours: 5.1, target: 8 },
];

export const TASKS_BY_DAY = [
  { day: 'Mon', completed: 42, delayed: 6 },
  { day: 'Tue', completed: 38, delayed: 9 },
  { day: 'Wed', completed: 51, delayed: 4 },
  { day: 'Thu', completed: 47, delayed: 7 },
  { day: 'Fri', completed: 55, delayed: 3 },
  { day: 'Sat', completed: 21, delayed: 2 },
];

export const EXPENSE_SPLIT = [
  { name: 'Travel', value: 18400 },
  { name: 'Food', value: 6200 },
  { name: 'Lodging', value: 9800 },
  { name: 'Mobile', value: 2100 },
];

/** A synthetic day route with numbered stops. */
export const SAMPLE_ROUTE: LatLng[] = [
  [12.9352, 77.6245],
  [12.9411, 77.6198],
  [12.9502, 77.6101],
  [12.9585, 77.6033],
  [12.9667, 77.5978],
  [12.9721, 77.5871],
  [12.9784, 77.5762],
];
