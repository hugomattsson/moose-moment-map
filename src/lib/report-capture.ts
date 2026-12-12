export type Observer = { lat: number; lng: number; accuracy: number | null };
export type BearingSource = 'device' | 'exif' | 'manual' | 'none';
export type PhotoMetadata = { latitude?: number; longitude?: number; GPSImgDirection?: number; DateTimeOriginal?: Date };
export const directions = [{ label: 'North', short: 'N', angle: 0 }, { label: 'Northeast', short: 'NE', angle: 45 }, { label: 'East', short: 'E', angle: 90 }, { label: 'Southeast', short: 'SE', angle: 135 }, { label: 'South', short: 'S', angle: 180 }, { label: 'Southwest', short: 'SW', angle: 225 }, { label: 'West', short: 'W', angle: 270 }, { label: 'Northwest', short: 'NW', angle: 315 }];
export function normalizeHeading(value: number) { return ((value % 360) + 360) % 360; }
export function resolveCapture(device: Observer | null, heading: number | null, exif: PhotoMetadata, now: number) {
  const hasGps = Number.isFinite(exif.latitude) && Number.isFinite(exif.longitude) && Math.abs(exif.latitude!) <= 90 && Math.abs(exif.longitude!) <= 180;
  const observer = device ?? (hasGps ? { lat: exif.latitude!, lng: exif.longitude!, accuracy: null } : null);
  const exifHeading = typeof exif.GPSImgDirection === 'number' && Number.isFinite(exif.GPSImgDirection) ? normalizeHeading(exif.GPSImgDirection) : null;
  const bearing = heading ?? (hasGps ? exifHeading : null);
  const source: BearingSource = heading !== null ? 'device' : bearing !== null ? 'exif' : 'none';
  const time = exif.DateTimeOriginal instanceof Date ? exif.DateTimeOriginal.getTime() : NaN;
  return { observer, bearing, source, oldPhoto: Number.isFinite(time) && now - time > 2 * 60 * 60 * 1000, observedAt: Number.isFinite(time) && time <= now ? new Date(time).toISOString() : new Date(now).toISOString() };
}
export function getPosition(): Promise<Observer | null> {
  return new Promise(resolve => {
    if (!navigator.geolocation) { resolve(null); return; }
    navigator.geolocation.getCurrentPosition(({ coords }) => resolve({ lat: coords.latitude, lng: coords.longitude, accuracy: coords.accuracy }), () => resolve(null), { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 });
  });
}
type CompassEvent = DeviceOrientationEvent & { webkitCompassHeading?: number; webkitCompassAccuracy?: number };
export function captureCompass(): { result: Promise<number | null>; stop: () => void } {
  let end: (value: number | null) => void = () => {};
  let timer: ReturnType<typeof setTimeout>;
  const finish = (value: number | null) => { clearTimeout(timer); window.removeEventListener('deviceorientation', handler); window.removeEventListener('deviceorientationabsolute', handler); end(value); };
  const handler = (event: Event) => {
    const e = event as CompassEvent;
    if (typeof e.webkitCompassHeading === 'number' && Number.isFinite(e.webkitCompassHeading) && (e.webkitCompassAccuracy === undefined || e.webkitCompassAccuracy >= 0)) finish(normalizeHeading(e.webkitCompassHeading));
    else if ((e.absolute || event.type === 'deviceorientationabsolute') && typeof e.alpha === 'number') finish(normalizeHeading(360 - e.alpha));
  };
  const result = new Promise<number | null>(resolve => { end = resolve; });
  window.addEventListener('deviceorientation', handler); window.addEventListener('deviceorientationabsolute', handler);
  timer = setTimeout(() => finish(null), 3500);
  const Orientation = window.DeviceOrientationEvent as typeof DeviceOrientationEvent & { requestPermission?: () => Promise<string> };
  if (Orientation?.requestPermission) void Orientation.requestPermission().then(permission => { if (permission !== 'granted') finish(null); }).catch(() => finish(null));
  return { result, stop: () => finish(null) };
}
export async function sanitizePhoto(file: File): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image(); img.src = url; await img.decode();
    const ratio = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas'); canvas.width = Math.max(1, Math.round(img.naturalWidth * ratio)); canvas.height = Math.max(1, Math.round(img.naturalHeight * ratio));
    const ctx = canvas.getContext('2d'); if (!ctx) throw new Error('Your browser couldn’t prepare this photo.');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Your browser couldn’t prepare this photo.')), 'image/jpeg', 0.85));
  } finally { URL.revokeObjectURL(url); }
}
