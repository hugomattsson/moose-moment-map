import { createFileRoute, Link } from '@tanstack/react-router';
import { ArrowLeft, TriangleAlert } from 'lucide-react';
import { MooseMark } from '@/components/moose/Brand';
export const Route = createFileRoute('/report')({
  head: () => ({ meta: [{ title: 'Report a moose · Moose Alert' }, { name: 'description', content: 'Moose reporting is coming soon. Never report while driving.' }, { property: 'og:title', content: 'Report a moose · Moose Alert' }, { property: 'og:description', content: 'Help someone on the road ahead.' }, { property: 'og:type', content: 'website' }, { name: 'twitter:card', content: 'summary' }] }),
  component: Report,
});
function Report() { return <main className="simple-page"><Link to="/" className="back-link"><ArrowLeft size={18}/> Back to live map</Link><span className="welcome-mark"><MooseMark/></span><span className="eyebrow">LOOK OUT FOR EACH OTHER</span><h1>Report a moose</h1><p>The reporting flow is coming in the next step.<br/>For now, explore the live map and stay aware.</p><div className="safety-note"><TriangleAlert size={23}/><div><strong>Never report while driving.</strong><p>Pull over in a safe place before using your phone.</p></div></div><Link to="/" className="primary-button">Return to map <ArrowLeft size={18}/></Link></main>; }
