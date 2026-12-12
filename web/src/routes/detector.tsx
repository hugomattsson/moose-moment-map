import { createFileRoute, ClientOnly } from '@tanstack/react-router';
import { lazy, Suspense } from 'react';

const Detector = lazy(() => import('@/components/moose/Detector'));

export const Route = createFileRoute('/detector')({
  head: () => ({
    meta: [
      { title: 'Invisible Moose Wall · MooseWall' },
      {
        name: 'description',
        content: 'MegaDetector V6 road-corridor moose detection and perspective invisible wall alerts.',
      },
      { property: 'og:title', content: 'Invisible Moose Wall · MooseWall' },
      { property: 'og:description', content: 'MegaDetector V6 road-corridor moose detection and perspective invisible wall alerts.' },
      { property: 'og:type', content: 'website' },
      { name: 'twitter:card', content: 'summary' },
    ],
  }),
  component: () => (
    <ClientOnly fallback={<div className="simple-page">Opening Invisible Moose Wall…</div>}>
      <Suspense fallback={<div className="simple-page">Opening Invisible Moose Wall…</div>}>
        <Detector />
      </Suspense>
    </ClientOnly>
  ),
});
