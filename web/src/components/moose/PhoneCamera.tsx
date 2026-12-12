import { useEffect, useRef, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { ArrowLeft, Camera, CircleStop, MapPin, Radar, ScanSearch, ShieldCheck, TriangleAlert } from 'lucide-react';
import { checkPhoneCameraFrame, type PhoneFrameResult } from '@/lib/phone-camera.functions';
import { COOLDOWN_AFTER_DETECTION_SECONDS, MOTION_HEIGHT, MOTION_WIDTH, motionFraction, shouldCheck, toGray } from '@/lib/phone-camera';
import { captureCompass, getPosition, type Observer } from '@/lib/report-capture';
import { ensureBrowserSession } from '@/lib/use-anon-session';
import { DirectionPicker } from './DirectionPicker';

type WakeLockSentinelLike = { release: () => Promise<void> };
type Log = { at: number; text: string; tone: 'info' | 'hit' | 'error' };

export default function PhoneCamera() {
  const video = useRef<HTMLVideoElement>(null), small = useRef<HTMLCanvasElement | null>(null), big = useRef<HTMLCanvasElement | null>(null);
  const stream = useRef<MediaStream | null>(null), wake = useRef<WakeLockSentinelLike | null>(null), timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const previous = useRef<Uint8Array | null>(null), lastCheck = useRef(0), cooldownUntil = useRef(0), busy = useRef(false);
  const [safe, setSafe] = useState(false), [running, setRunning] = useState(false), [starting, setStarting] = useState(false);
  const [observer, setObserver] = useState<Observer | null>(null), [bearing, setBearing] = useState<number | null>(null);
  const [motion, setMotion] = useState(0), [checks, setChecks] = useState(0), [detection, setDetection] = useState<{ reportId: string; confidence: number; at: number } | null>(null);
  const [log, setLog] = useState<Log[]>([]), [error, setError] = useState(''), [hidden, setHidden] = useState(false);
  const check = useServerFn(checkPhoneCameraFrame);
  const state = useRef({ observer, bearing }); state.current = { observer, bearing };
  const note = (text: string, tone: Log['tone'] = 'info') => setLog(items => [{ at: Date.now(), text, tone }, ...items].slice(0, 6));

  async function sendFrame(reason: 'motion' | 'manual') {
    const v = video.current, { observer: where, bearing: facing } = state.current;
    if (!v || !where || busy.current || v.videoWidth === 0) return;
    busy.current = true; lastCheck.current = Date.now();
    try {
      const canvas = big.current ?? (big.current = document.createElement('canvas'));
      const scale = Math.min(1, 960 / v.videoWidth); canvas.width = Math.round(v.videoWidth * scale); canvas.height = Math.round(v.videoHeight * scale);
      canvas.getContext('2d')!.drawImage(v, 0, 0, canvas.width, canvas.height);
      const image = canvas.toDataURL('image/jpeg', .8).split(',')[1] ?? '';
      note(reason === 'motion' ? 'Movement seen — checking with AI…' : 'Checking this frame with AI…');
      const result: PhoneFrameResult = await check({ data: { image, lat: where.lat, lng: where.lng, accuracy_m: where.accuracy, bearing_deg: facing, observed_at: new Date().toISOString(), safe_to_report: true } });
      if (result.status === 'throttled') return;
      setChecks(n => n + 1);
      if (result.status === 'detected' && result.reportId) {
        cooldownUntil.current = Date.now() + COOLDOWN_AFTER_DETECTION_SECONDS * 1000;
        setDetection({ reportId: result.reportId, confidence: result.confidence, at: Date.now() });
        note(`Moose detected (${Math.round(result.confidence * 100)}%) — added to the live map`, 'hit');
        try { navigator.vibrate?.([200, 100, 200]); } catch { /* optional */ }
      } else note('No moose in this frame.');
    } catch (failure) {
      note(failure instanceof Error ? failure.message : 'The AI check failed. Trying again on the next movement.', 'error');
    } finally { busy.current = false; }
  }

  function tick() {
    const v = video.current; if (!v || v.readyState < 2) return;
    const canvas = small.current ?? (small.current = Object.assign(document.createElement('canvas'), { width: MOTION_WIDTH, height: MOTION_HEIGHT }));
    const context = canvas.getContext('2d', { willReadFrequently: true }); if (!context) return;
    context.drawImage(v, 0, 0, MOTION_WIDTH, MOTION_HEIGHT);
    const gray = toGray(context.getImageData(0, 0, MOTION_WIDTH, MOTION_HEIGHT).data);
    const amount = motionFraction(previous.current, gray); previous.current = gray; setMotion(amount);
    if (shouldCheck({ motion: amount, now: Date.now(), lastCheck: lastCheck.current, cooldownUntil: cooldownUntil.current, busy: busy.current })) void sendFrame('motion');
  }

  async function requestWakeLock() {
    try { const nav = navigator as Navigator & { wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinelLike> } }; wake.current = (await nav.wakeLock?.request('screen')) ?? null; } catch { wake.current = null; }
  }

  async function start() {
    setError(''); setStarting(true);
    try {
      const compass = captureCompass(); // must start inside the tap (iOS permission)
      const [media, position, heading] = await Promise.all([
        navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false }),
        getPosition(), compass.result, ensureBrowserSession(),
      ]);
      stream.current = media;
      if (video.current) { video.current.srcObject = media; await video.current.play().catch(() => undefined); }
      if (!position) setError('Location is needed to place detections on the map. Allow location access and try again.');
      setObserver(position); setBearing(heading);
      await requestWakeLock();
      previous.current = null; timer.current = setInterval(tick, 1000); setRunning(true);
      note(heading === null ? 'Camera running. Set which way the camera faces below.' : 'Camera running. Watching for movement.');
    } catch {
      setError('Could not start the camera. Allow camera, location and motion access, then try again.'); stop();
    } finally { setStarting(false); }
  }

  function stop() {
    if (timer.current) clearInterval(timer.current); timer.current = null;
    stream.current?.getTracks().forEach(track => track.stop()); stream.current = null;
    void wake.current?.release().catch(() => undefined); wake.current = null;
    setRunning(false); setMotion(0);
  }

  useEffect(() => {
    const visibility = () => { setHidden(document.hidden); if (!document.hidden && stream.current) void requestWakeLock(); };
    document.addEventListener('visibilitychange', visibility);
    return () => { document.removeEventListener('visibilitychange', visibility); stop(); };
  }, []);

  const motionPercent = Math.min(100, Math.round(motion * 400));
  return <main className="cameras-page phone-camera-page">
    <Link to="/cameras" className="back-link"><ArrowLeft size={18} />Back to cameras</Link>
    <div className="eyebrow"><Camera size={18} /> PHONE AS A TRAIL CAMERA</div>
    <h1>Turn this phone into a moose detector.</h1>
    <p>Put the phone on a stand or in a window, pointing at a game trail or roadside. It watches for movement and asks AI only when something moves. Detected moose appear on the live map with this phone’s position and direction.</p>

    <div className="phone-camera-view">
      <video ref={video} playsInline muted aria-label="Camera preview" />
      {!running && <div className="phone-camera-placeholder"><Camera size={42} /><p>The camera preview appears here.</p></div>}
      {running && <div className="phone-camera-hud"><span className={`live-dot${motion > .015 ? ' is-moving' : ''}`} />{hidden ? 'Paused while the screen is hidden' : 'Watching'} · {checks} AI checks<div className="motion-meter" aria-label={`Movement ${motionPercent}%`}><i style={{ width: `${motionPercent}%` }} /></div></div>}
      {detection && Date.now() - detection.at < 120000 && <div className="phone-camera-detection" role="alert"><TriangleAlert size={28} /><div><strong>Moose detected</strong><span>{Math.round(detection.confidence * 100)}% sure · added to the live map</span></div></div>}
    </div>

    {!running ? <>
      <div className="safety-note"><ShieldCheck /><div><strong>Set up while stopped</strong><p>Use a phone that stays in one place. Never handle it while driving. Keep it plugged in: the screen stays on while it watches.</p></div></div>
      <label className="safe-confirm"><input type="checkbox" checked={safe} onChange={event => setSafe(event.target.checked)} />The phone is placed safely and nobody is driving with it</label>
      <button className="primary-button" disabled={!safe || starting} onClick={() => void start()}><Radar size={19} />{starting ? 'Starting camera…' : 'Start watching'}</button>
    </> : <>
      <div className="phone-camera-status">
        <p><MapPin size={16} />{observer ? `Position ±${Math.round(observer.accuracy ?? 0)} m` : 'No position yet'}{bearing !== null ? ` · facing ${Math.round(bearing)}°` : ''}</p>
        <button className="secondary-button" onClick={() => void getPosition().then(position => { if (position) { setObserver(position); setError(''); } })}><MapPin size={16} />Update position</button>
      </div>
      <fieldset><legend>Which way does the camera face?</legend><DirectionPicker value={bearing} prefix="Facing" skip="Unknown" onChange={setBearing} /></fieldset>
      <div className="flow-actions">
        <button className="secondary-button" disabled={busy.current || !observer} onClick={() => void sendFrame('manual')}><ScanSearch size={18} />Check now</button>
        <button className="primary-button" onClick={stop}><CircleStop size={18} />Stop</button>
      </div>
      {detection && <Link className="secondary-button" to="/" search={{ lat: observer?.lat, lng: observer?.lng } as never}>See it on the live map</Link>}
    </>}
    {error && <p role="alert" className="flow-warning">{error}</p>}
    {log.length > 0 && <ul className="phone-camera-log" aria-live="polite">{log.map(item => <li key={item.at} className={`is-${item.tone}`}>{new Date(item.at).toLocaleTimeString()} · {item.text}</li>)}</ul>}
    <p className="capture-note">Frames are only sent when something moves, and metadata is removed before storage. Only frames with a moose are saved. Works best in daylight.</p>
  </main>;
}
