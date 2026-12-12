import { Link } from '@tanstack/react-router';
import { ArrowUpRight, ShieldCheck } from 'lucide-react';
import { MooseMark } from './Brand';
export function Header() {
  return <header className="app-header"><Link to="/" className="brand" aria-label="MooseWall home"><span className="brand-mark"><MooseMark /></span><span>Moose<span className="font-normal">Wall</span><small>A little awareness. A safer journey.</small></span></Link><nav aria-label="Main navigation"><Link to="/" activeOptions={{ exact: true }} activeProps={{ className: 'nav-active' }}>Live map</Link><Link to="/road-cameras" activeProps={{ className: 'nav-active' }}>Road cameras</Link><Link to="/cameras" activeProps={{ className: 'nav-active' }}>Trail cameras</Link><Link to="/onboarding" activeProps={{ className: 'nav-active' }}>How it works</Link><Link to="/phone-camera" activeProps={{ className: 'nav-active' }}>Phone cam</Link><Link to="/detector" activeProps={{ className: 'nav-active' }}>Detector</Link><Link to="/about" activeProps={{ className: 'nav-active' }}>About <ArrowUpRight size={14}/></Link></nav><span className="header-purpose"><ShieldCheck size={17}/> Made for safer roads</span></header>;
}
