import { useEffect, useState } from 'react';
import { Camera, X } from 'lucide-react';
import type { RoadCamera } from '@/lib/road-cameras';

function aiOutcome(camera: RoadCamera, now: number): string {
  if (!camera.last_ai_checked_at) return camera.last_ai_status === 'failed' ? 'Last checked by AI: unavailable' : 'Last checked by AI: not yet checked';
  const minutes = Math.max(0, Math.floor((now - Date.parse(camera.last_ai_checked_at)) / 60000));
  const outcome = camera.last_ai_wildlife_present
    ? camera.last_ai_species === 'deer' ? 'deer detected' : camera.last_ai_species === 'wild_boar' ? 'wild boar detected' : 'moose detected'
    : 'no moose';
  return `Last checked by AI: ${minutes} min ago – ${outcome}`;
}

export function RoadCameraDetails({ camera, now, onClose }: { camera: RoadCamera; now: number; onClose: () => void }) {
  const [url, setUrl] = useState<string | null>(null), [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    setUrl(null); setFailed(false);
    fetch(`/api/road-camera-image?id=${encodeURIComponent(camera.id)}`).then(async response => {
      const value: unknown = await response.json();
      if (!response.ok || !value || typeof value !== 'object' || !('url' in value) || typeof value.url !== 'string') throw new Error('Image unavailable');
      if (active) setUrl(value.url);
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [camera.id, camera.photo_time]);
  return <section className="road-camera-details" aria-label="Road camera details">
    <button className="detail-close" aria-label="Close road camera" onClick={onClose}><X size={20} /></button>
    <div className="eyebrow"><Camera size={14} /> TRAFIKVERKET ROAD CAMERA</div>
    <h2>{camera.name}</h2>
    <p>{camera.active ? 'Active camera' : 'Inactive camera'}{camera.bearing_deg !== null ? ` · Facing ${Math.round(camera.bearing_deg)}°` : ''}</p>
    {url ? <figure><img src={url} alt={`Latest view from ${camera.name}`} /><figcaption>Image: Trafikverket</figcaption></figure> : <div className="road-camera-image-placeholder">{failed ? 'Latest image unavailable' : 'Loading latest image…'}</div>}
    <p><strong>Image time:</strong> {camera.photo_time ? new Intl.DateTimeFormat('en-SE', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(camera.photo_time)) : 'Unavailable'}</p>
    <p className="road-camera-ai" role="status">{aiOutcome(camera, now)}</p>
    <small>AI checks can miss wildlife. No detection never means the road is safe.</small>
  </section>;
}
