import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { ArrowRight, Camera, ShieldCheck } from 'lucide-react';
import { MooseMark } from '@/components/moose/Brand';
import { WildlifeStats, WildlifeSources } from '@/components/moose/WildlifeStats';
export const Route = createFileRoute('/onboarding')({
  head: () => ({ meta: [{ title: 'Welcome to Moose Alert' }, { name: 'description', content: 'Welcome to community-powered wildlife awareness.' }, { property: 'og:title', content: 'Welcome to Moose Alert' }, { property: 'og:description', content: 'A little awareness. A safer journey.' }, { property: 'og:type', content: 'website' }, { name: 'twitter:card', content: 'summary' }] }),
  component: Onboarding,
});
function Onboarding() {
  const navigate = useNavigate();
  function start() { try { localStorage.setItem('moose-alert-onboarding-seen', 'true'); } catch { /* Optional preference; blocked storage never prevents navigation. */ } void navigate({ to: '/' }); }
  return <main className="welcome-page"><span className="welcome-mark"><MooseMark/></span><span className="eyebrow">A LITTLE AWARENESS. A SAFER JOURNEY.</span><h1>Welcome to Moose Alert</h1><p>A community looking out for wildlife—and each other.</p><div className="welcome-stats"><WildlifeStats compact/></div><div className="step-grid">{[1, 2, 3].map(step => <section className="step-card" key={step}><span className="step-number">0{step}</span><h2>Step {step}</h2><p>More details coming soon.</p><div className="placeholder-line"/><div className="placeholder-line short"/></section>)}</div><div className="flex flex-wrap items-center justify-center gap-3"><button className="primary-button" onClick={start}>Get started <ArrowRight size={19}/></button><Link to="/cameras" className="secondary-button" onClick={() => { try { localStorage.setItem('moose-alert-onboarding-seen', 'true'); } catch { /* ignore */ } }}><Camera size={17}/> Onboard a camera</Link></div><span className="welcome-safety"><ShieldCheck size={16}/> Never report while driving.</span><WildlifeSources/></main>;
}
