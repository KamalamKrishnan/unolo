import { lazy, Suspense, type ComponentType } from 'react';
import { mapConfig, type MapProviderName } from '@/config/maps';
import { Skeleton } from '@/components/ui/Feedback';
import type { MapViewProps } from './types';

export * from './types';

/** Provider registry — add `google: lazy(() => import('./GoogleMapView'))` when needed. */
const providers: Record<MapProviderName, ComponentType<MapViewProps>> = {
  leaflet: lazy(() => import('./LeafletMapView')),
};

/** The only map component pages should use. Lazy-loads the provider so map code stays out of the main bundle. */
export function MapView(props: MapViewProps) {
  const Impl = providers[mapConfig.provider];
  return (
    <Suspense fallback={<Skeleton className="w-full rounded-card" style={{ height: props.height ?? 400 }} />}>
      <Impl {...props} />
    </Suspense>
  );
}
