import { createFileRoute, ClientOnly } from '@tanstack/react-router';
import { lazy, Suspense } from 'react';
const PhoneCamera = lazy(() => import('@/components/moose/PhoneCamera'));
export const Route = createFileRoute('/phone-camera')({
  head: () => ({ meta: [{ title: 'Phone as a trail camera · MooseWall' }, { name: 'description', content: 'Turn a phone into a moose detector that reports to the live map.' }, { property: 'og:title', content: 'Phone as a trail camera · MooseWall' }, { property: 'og:description', content: 'Any phone can become a wildlife sensor.' }, { property: 'og:type', content: 'website' }, { name: 'twitter:card', content: 'summary' }] }),
  component: () => <ClientOnly fallback={<div className="simple-page">Opening camera…</div>}><Suspense fallback={<div className="simple-page">Opening camera…</div>}><PhoneCamera /></Suspense></ClientOnly>,
});
