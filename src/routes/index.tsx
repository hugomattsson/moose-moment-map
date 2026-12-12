import { ClientOnly, createFileRoute, useNavigate } from '@tanstack/react-router';
import { lazy, Suspense, useEffect } from 'react';
import { z } from 'zod';
import { reportsOptions } from '@/lib/reports';
const MapDashboard = lazy(() => import('@/components/moose/MapDashboard'));
export const Route = createFileRoute('/')({
  head: () => ({ meta: [{ title: 'Moose Alert · Live wildlife map' }, { name: 'description', content: 'Community-powered moose sightings for a safer journey. Explore the live map and stay aware on the road.' }, { property: 'og:title', content: 'Moose Alert · Live wildlife map' }, { property: 'og:description', content: 'A little awareness. A safer journey.' }, { property: 'og:type', content: 'website' }, { name: 'twitter:card', content: 'summary' }] }),
  validateSearch: z.object({ lat: z.number().optional(), lng: z.number().optional(), reported: z.string().optional() }),
  loader: ({ context }) => context.queryClient.ensureQueryData(reportsOptions()),
  errorComponent: () => <div className="simple-page"><h1>The map couldn’t load</h1><p>Please refresh to try again.</p></div>,
  notFoundComponent: () => <div className="simple-page"><h1>Map not found</h1></div>,
  component: Index,
});
function Index() {
  const navigate = useNavigate();
  const search = Route.useSearch();
  useEffect(() => { try { if (!localStorage.getItem('moose-alert-onboarding-seen')) void navigate({ to: '/onboarding', replace: true }); } catch { /* The map remains available when storage is blocked. */ } }, [navigate]);
  return <ClientOnly fallback={<MapLoading/>}><Suspense fallback={<MapLoading/>}><MapDashboard center={search.lat !== undefined && search.lng !== undefined && Math.abs(search.lat) <= 90 && Math.abs(search.lng) <= 180 ? [search.lat, search.lng] : null} reported={!!search.reported}/></Suspense></ClientOnly>;
}
function MapLoading() { return <div className="map-loading" role="status"><span className="status-dot"/> Opening the live map…</div>; }
