import { ClientOnly, createFileRoute, useNavigate } from '@tanstack/react-router';
import { lazy, Suspense, useEffect } from 'react';
import { reportsOptions } from '@/lib/reports';
const MapDashboard = lazy(() => import('@/components/moose/MapDashboard'));
export const Route = createFileRoute('/')({
  head: () => ({ meta: [{ title: 'Moose Alert · Live wildlife map' }, { name: 'description', content: 'Community-powered moose sightings for a safer journey. Explore the live map and stay aware on the road.' }, { property: 'og:title', content: 'Moose Alert · Live wildlife map' }, { property: 'og:description', content: 'A little awareness. A safer journey.' }, { property: 'og:type', content: 'website' }, { name: 'twitter:card', content: 'summary' }] }),
  loader: ({ context }) => context.queryClient.ensureQueryData(reportsOptions()),
  errorComponent: () => <div className="simple-page"><h1>The map couldn’t load</h1><p>Please refresh to try again.</p></div>,
  notFoundComponent: () => <div className="simple-page"><h1>Map not found</h1></div>,
  component: Index,
});
function Index() {
  const navigate = useNavigate();
  useEffect(() => { try { if (!localStorage.getItem('moose-alert-onboarding-seen')) void navigate({ to: '/onboarding', replace: true }); } catch { /* The map remains available when storage is blocked. */ } }, [navigate]);
  return <ClientOnly fallback={<MapLoading/>}><Suspense fallback={<MapLoading/>}><MapDashboard/></Suspense></ClientOnly>;
}
function MapLoading() { return <div className="map-loading" role="status"><span className="status-dot"/> Opening the live map…</div>; }
