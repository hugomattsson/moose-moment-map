import { useEffect } from 'react';
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { ArrowRight, Camera, Car, Map as MapIcon, ShieldCheck } from 'lucide-react';
import { MooseMark } from '@/components/moose/Brand';
import { WildlifeStats, WildlifeSources } from '@/components/moose/WildlifeStats';
export const Route = createFileRoute('/onboarding')({
  head: () => ({ meta: [{ title: 'Welcome to Moose Alert' }, { name: 'description', content: 'Welcome to community-powered wildlife awareness.' }, { property: 'og:title', content: 'Welcome to Moose Alert' }, { property: 'og:description', content: 'A little awareness. A safer journey.' }, { property: 'og:type', content: 'website' }, { name: 'twitter:card', content: 'summary' }] }),
  component: Onboarding,
});
const ONBOARDING_STEPS = [
  { icon: Camera, title: 'Spot and report', text: 'A passenger sees a moose? Snap a photo or tap Quick report. We save the position and compass direction, and AI checks that it really is a moose.' },
  { icon: MapIcon, title: 'The map finds the moose', text: 'Reports from different angles are combined to pinpoint the moose and where it is heading. Road stretches at risk turn red, like traffic jams.' },
  { icon: Car, title: 'Get warned on the road', text: 'Turn on Drive mode before you set off. You hear and see a warning before you reach a moose — no tapping needed.' },
];
function Onboarding() {
  const navigate = useNavigate();
  // Seeing the welcome page once is enough: after this, "Live map" in the menu opens the map instead of redirecting back here.
  useEffect(() => { try { localStorage.setItem('moose-alert-onboarding-seen', 'true'); } catch { /* storage blocked: the map never redirects then */ } }, []);
  function start() { try { localStorage.setItem('moose-alert-onboarding-seen', 'true'); } catch { /* Optional preference; blocked storage never prevents navigation. */ } void navigate({ to: '/' }); }
  return <main className="welcome-page"><span className="welcome-mark"><MooseMark/></span><span className="eyebrow">A LITTLE AWARENESS. A SAFER JOURNEY.</span><h1>Welcome to Moose Alert</h1><p>A community looking out for wildlife—and each other.</p><div className="welcome-stats"><WildlifeStats compact/></div><div className="step-grid">{ONBOARDING_STEPS.map((step, index) => <section className="step-card" key={step.title}><span className="step-number">0{index + 1}</span><step.icon size={26} className="step-icon" /><h2>{step.title}</h2><p>{step.text}</p></section>)}</div><div className="flex flex-wrap items-center justify-center gap-3"><button className="primary-button" onClick={start}>Get started <ArrowRight size={19}/></button><Link to="/cameras" className="secondary-button" onClick={() => { try { localStorage.setItem('moose-alert-onboarding-seen', 'true'); } catch { /* ignore */ } }}><Camera size={17}/> Onboard a camera</Link></div><span className="welcome-safety"><ShieldCheck size={16}/> Never report while driving.</span><WildlifeSources/></main>;
}
