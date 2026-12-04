/**
 * Turns a day's location samples into halts, travel and untracked gaps (Dashboard → Timeline).
 * Pure functions, no database access. Rules (also in docs/API_DOCUMENTATION.md, "How the timeline is built"):
 *
 * - A halt is a run of GPS samples that stay within HALT_RADIUS_M of the run's first sample for at least HALT_MIN_MINUTES.
 * - Consecutive samples further apart than TRACKING_GAP_MINUTES leave an untracked gap.
 * - Samples sent with GPS off carry a stale position: they count as a gap ("GPS off"), not as distance.
 * - Travel is everything else between halts. Its distance is the sum of straight lines between samples,
 *   skipping jumps faster than MAX_SPEED_KMH (GPS glitches).
 */
import { HALT_MIN_MINUTES, HALT_RADIUS_M, TRACKING_GAP_MINUTES } from '@fieldops/shared';

export interface Sample {
  at: Date;
  lat: number;
  lng: number;
  battery: number | null;
  gpsOn: boolean;
  address: string | null;
}

export const MAX_SPEED_KMH = 200;
/** Movement shorter than this between halts is GPS drift, not travel. */
export const MIN_TRAVEL_KM = 0.1;

const R_EARTH_M = 6_371_000;
const rad = (d: number) => (d * Math.PI) / 180;

/** Great-circle distance in metres. */
export function haversineM(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R_EARTH_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

const minutes = (a: Date, b: Date) => (b.getTime() - a.getTime()) / 60_000;

export type Segment =
  | { kind: 'halt'; start: Date; end: Date; lat: number; lng: number; address: string | null; battery: number | null }
  | { kind: 'travel'; start: Date; end: Date; distanceM: number }
  | { kind: 'gap'; start: Date; end: Date; gpsOff: boolean };

export interface Segmentation {
  segments: Segment[];
  distanceM: number;
  trackedMinutes: number;
}

/** Index ranges [first, last] of halts. Samples must be sorted by time. */
function findHalts(s: Sample[]): [number, number][] {
  const halts: [number, number][] = [];
  let i = 0;
  while (i < s.length) {
    if (!s[i]!.gpsOn) {
      i++;
      continue;
    }
    let j = i;
    while (j + 1 < s.length && s[j + 1]!.gpsOn && minutes(s[j]!.at, s[j + 1]!.at) <= TRACKING_GAP_MINUTES && haversineM(s[i]!, s[j + 1]!) <= HALT_RADIUS_M) j++;
    if (j > i && minutes(s[i]!.at, s[j]!.at) >= HALT_MIN_MINUTES) {
      halts.push([i, j]);
      i = j + 1;
    } else i++;
  }
  return halts;
}

export function segment(samples: Sample[]): Segmentation {
  const s = [...samples].sort((a, b) => a.at.getTime() - b.at.getTime());
  const haltOf = new Array<number>(s.length).fill(-1);
  const halts = findHalts(s);
  halts.forEach(([a, b], h) => {
    for (let k = a; k <= b; k++) haltOf[k] = h;
  });

  const segments: Segment[] = [];
  let distanceM = 0;
  let trackedMinutes = 0;
  let travel: { start: Date; end: Date; distanceM: number } | null = null;
  let gap: { start: Date; end: Date; gpsOff: boolean } | null = null;
  const flushTravel = () => {
    if (travel && travel.distanceM >= MIN_TRAVEL_KM * 1000) {
      segments.push({ kind: 'travel', ...travel });
      distanceM += travel.distanceM;
    }
    travel = null;
  };
  const flushGap = () => {
    if (gap) segments.push({ kind: 'gap', ...gap });
    gap = null;
  };

  for (let k = 0; k < s.length; k++) {
    const h = haltOf[k]!;
    if (h >= 0 && halts[h]![0] === k) {
      flushTravel();
      flushGap();
      const [a, b] = halts[h]!;
      const run = s.slice(a, b + 1);
      segments.push({
        kind: 'halt',
        start: s[a]!.at,
        end: s[b]!.at,
        lat: run.reduce((t, p) => t + p.lat, 0) / run.length,
        lng: run.reduce((t, p) => t + p.lng, 0) / run.length,
        address: run.find((p) => p.address)?.address ?? null,
        battery: s[a]!.battery,
      });
    }
    if (k + 1 >= s.length) break;
    const a = s[k]!;
    const b = s[k + 1]!;
    const dt = minutes(a.at, b.at);
    const inHalt = h >= 0 && haltOf[k + 1] === h;

    if (dt > TRACKING_GAP_MINUTES || !a.gpsOn || !b.gpsOn) {
      // Untracked: no samples for a while, or the position is stale because GPS is off.
      flushTravel();
      const off = !a.gpsOn || !b.gpsOn;
      if (gap) {
        gap.end = b.at;
        gap.gpsOff ||= off;
      } else gap = { start: a.at, end: b.at, gpsOff: off };
      continue;
    }
    flushGap();
    trackedMinutes += dt;
    if (inHalt) continue;
    const d = haversineM(a, b);
    const glitch = dt > 0 ? d / 1000 / (dt / 60) > MAX_SPEED_KMH : d > 0;
    if (travel) travel.end = b.at;
    else travel = { start: a.at, end: b.at, distanceM: 0 };
    if (!glitch) travel.distanceM += d;
  }
  flushTravel();
  flushGap();
  return { segments, distanceM, trackedMinutes: Math.round(trackedMinutes) };
}
