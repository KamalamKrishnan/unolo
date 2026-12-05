import type { ReactNode } from 'react';

export type LatLng = [lat: number, lng: number];

export type MarkerTone = 'success' | 'danger' | 'warning' | 'info' | 'neutral';

export interface MapMarker {
  id: string;
  position: LatLng;
  /** Text shown in a label chip next to the marker (reference: employee name on Live Location). */
  label?: string;
  /** Tooltip and accessible name when there is no label chip (dense maps such as client lists). */
  title?: string;
  tone?: MarkerTone;
  /** Renders a numbered pin instead of a dot (reference: Timeline stops 1, 2, 3…). */
  number?: number;
  /** Content of the popup opened on click. */
  popup?: ReactNode;
}

export interface MapPolyline {
  id: string;
  positions: LatLng[];
  color?: string;
  /** Dashed line, e.g. for straight-line gaps without GPS. */
  dashed?: boolean;
}

export interface MapCircle {
  id: string;
  center: LatLng;
  radiusMeters: number;
  color?: string;
}

/** Provider-agnostic contract. Every map implementation must satisfy this. */
export interface MapViewProps {
  markers?: MapMarker[];
  polylines?: MapPolyline[];
  circles?: MapCircle[];
  /** Fit the viewport to all markers/lines whenever they change (default true). */
  fitToData?: boolean;
  center?: LatLng;
  zoom?: number;
  /** Highlights and pans to this marker. */
  selectedId?: string;
  onMarkerClick?: (id: string) => void;
  /** Click on the map surface (location pickers). */
  onMapClick?: (pos: LatLng) => void;
  height?: number | string;
  className?: string;
  /** Accessible description of what the map shows. */
  ariaLabel: string;
}
