import { createFileRoute } from '@tanstack/react-router';
import ReportFlow from '@/components/moose/ReportFlow';
export const Route = createFileRoute('/report')({
  head: () => ({ meta: [{ title: 'Report a moose · MooseWall' }, { name: 'description', content: 'Safely report a moose near the road with a photo or your position. Never report while driving.' }, { property: 'og:title', content: 'Report a moose · MooseWall' }, { property: 'og:description', content: 'Help someone on the road ahead.' }, { property: 'og:type', content: 'website' }, { name: 'twitter:card', content: 'summary' }] }),
  component: ReportFlow,
});
