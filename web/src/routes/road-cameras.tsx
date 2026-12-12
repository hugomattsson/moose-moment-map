import { ClientOnly, createFileRoute } from '@tanstack/react-router';
import { lazy, Suspense } from 'react';
import { z } from 'zod';

const RoadCamerasPage = lazy(() => import('@/components/moose/RoadCamerasPage'));
export const Route = createFileRoute('/road-cameras')({
  validateSearch: z.object({ q: z.string().optional(), status: z.string().optional(), page: z.number().optional(), camera: z.string().optional() }),
  head: () => ({ meta: [
    { title: 'Road cameras · MooseWall' },
    { name: 'description', content: 'Browse Trafikverket road cameras, latest images and wildlife AI checks across Sweden.' },
    { property: 'og:title', content: 'Road cameras · MooseWall' },
    { property: 'og:description', content: 'Explore Swedish road camera views with Trafikverket attribution and wildlife check results.' },
    { property: 'og:type', content: 'website' },
    { name: 'twitter:card', content: 'summary' },
  ] }),
  component: () => <ClientOnly fallback={<div className="simple-page">Opening road cameras…</div>}><Suspense fallback={<div className="simple-page">Opening road cameras…</div>}><RoadCamerasPage /></Suspense></ClientOnly>,
});