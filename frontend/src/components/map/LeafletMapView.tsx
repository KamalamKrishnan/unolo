import { useEffect, useMemo } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Circle, MapContainer, Marker, Polyline, Popup, TileLayer, useMap, useMapEvents } from 'react-leaflet';
import { mapConfig } from '@/config/maps';
import { cn } from '@/lib/cn';
import type { LatLng, MapMarker, MapViewProps, MarkerTone } from './types';

const TONE_HEX: Record<MarkerTone, string> = {
  success: '#40A636',
  danger: '#F54747',
  warning: '#F59E0B',
  info: '#2563EB',
  neutral: '#6B7280',
};

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

function iconFor(m: MapMarker, selected: boolean): L.DivIcon {
  const color = TONE_HEX[m.tone ?? 'info'];
  if (m.number !== undefined) {
    // Numbered teardrop pin (Timeline stops)
    return L.divIcon({
      className: 'fo-marker',
      iconSize: [30, 40],
      iconAnchor: [15, 38],
      popupAnchor: [0, -34],
      html: `<svg width="30" height="40" viewBox="0 0 30 40" aria-hidden="true"><path d="M15 39C15 39 28 24.5 28 14.5A13 13 0 0 0 2 14.5C2 24.5 15 39 15 39Z" fill="${color}" stroke="#fff" stroke-width="2"/><text x="15" y="19" text-anchor="middle" font-size="12" font-weight="700" fill="#fff" font-family="Inter,Arial">${m.number}</text></svg>`,
    });
  }
  // Dot with optional name label (Live Location)
  const ring = selected ? `box-shadow:0 0 0 4px ${color}55;` : '';
  const label = m.label
    ? `<span style="position:absolute;left:50%;top:22px;transform:translateX(-50%);white-space:nowrap;background:#fff;border:1px solid #DEE2E6;border-radius:4px;padding:2px 6px;font-size:12px;color:#212529;box-shadow:0 1px 3px rgba(0,0,0,.12)">${escapeHtml(m.label)}</span>`
    : '';
  return L.divIcon({
    className: 'fo-marker',
    iconSize: [22, 22],
    iconAnchor: [11, 11],
    popupAnchor: [0, -12],
    html: `<span style="position:relative;display:block;width:22px;height:22px"><span style="display:block;width:22px;height:22px;border-radius:9999px;background:${color};border:3px solid #fff;${ring}box-sizing:border-box;box-shadow:0 1px 4px rgba(0,0,0,.3)"></span>${label}</span>`,
  });
}

function FitBounds({ points, enabled }: { points: LatLng[]; enabled: boolean }) {
  const map = useMap();
  const key = points.map((p) => p.join(',')).join('|');
  useEffect(() => {
    if (!enabled || points.length === 0) return;
    if (points.length === 1) map.setView(points[0]!, Math.max(map.getZoom(), 14));
    else map.fitBounds(L.latLngBounds(points), { padding: [40, 40], maxZoom: 16 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled, map]);
  return null;
}

function PanToSelected({ marker }: { marker?: MapMarker }) {
  const map = useMap();
  useEffect(() => {
    if (marker) map.panTo(marker.position, { animate: true });
  }, [marker, map]);
  return null;
}

function ClickHandler({ onMapClick }: { onMapClick?: (p: LatLng) => void }) {
  useMapEvents({ click: (e) => onMapClick?.([e.latlng.lat, e.latlng.lng]) });
  return null;
}

/** Keeps tiles correct when the container resizes (sidebar collapse, drawer open). */
function InvalidateOnResize() {
  const map = useMap();
  useEffect(() => {
    const el = map.getContainer();
    const ro = new ResizeObserver(() => map.invalidateSize());
    ro.observe(el);
    return () => ro.disconnect();
  }, [map]);
  return null;
}

export default function LeafletMapView({
  markers = [],
  polylines = [],
  circles = [],
  fitToData = true,
  center,
  zoom,
  selectedId,
  onMarkerClick,
  onMapClick,
  height = 400,
  className,
  ariaLabel,
}: MapViewProps) {
  const points = useMemo<LatLng[]>(() => [...markers.map((m) => m.position), ...polylines.flatMap((p) => p.positions), ...circles.map((c) => c.center)], [markers, polylines, circles]);
  const selected = markers.find((m) => m.id === selectedId);

  return (
    <div role="region" aria-label={ariaLabel} className={cn('relative overflow-hidden rounded-card', className)} style={{ height }}>
      <MapContainer
        center={center ?? points[0] ?? mapConfig.defaultCenter}
        zoom={zoom ?? mapConfig.defaultZoom}
        maxZoom={mapConfig.maxZoom}
        scrollWheelZoom
        className="h-full w-full"
      >
        <TileLayer url={mapConfig.tileUrl} attribution={mapConfig.attribution} maxZoom={mapConfig.maxZoom} />
        {polylines.map((p) => (
          <Polyline key={p.id} positions={p.positions} pathOptions={{ color: p.color ?? '#40A636', weight: 4, opacity: 0.9, dashArray: p.dashed ? '6 8' : undefined }} />
        ))}
        {circles.map((c) => (
          <Circle key={c.id} center={c.center} radius={c.radiusMeters} pathOptions={{ color: c.color ?? '#2563EB', weight: 2, fillOpacity: 0.12 }} />
        ))}
        {markers.map((m) => (
          <Marker
            key={m.id}
            position={m.position}
            icon={iconFor(m, m.id === selectedId)}
            title={m.label ?? m.title}
            alt={m.label ?? m.title ?? (m.number !== undefined ? `Stop ${m.number}` : 'Location')}
            keyboard
            zIndexOffset={m.id === selectedId ? 1000 : 0}
            eventHandlers={{ click: () => onMarkerClick?.(m.id) }}
          >
            {m.popup && <Popup>{m.popup}</Popup>}
          </Marker>
        ))}
        <FitBounds points={points} enabled={fitToData && !center} />
        <PanToSelected marker={selected} />
        <ClickHandler onMapClick={onMapClick} />
        <InvalidateOnResize />
      </MapContainer>
    </div>
  );
}
