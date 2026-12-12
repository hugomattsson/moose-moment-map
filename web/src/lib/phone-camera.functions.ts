import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { requireSupabaseAuth } from '@/integrations/supabase/auth-middleware';

const frameSchema = z.object({
  image: z.string().min(100).max(1_500_000), // base64 JPEG, about 1 MB at most
  lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180), accuracy_m: z.number().nonnegative().nullable(),
  bearing_deg: z.number().min(0).lt(360).nullable(), observed_at: z.iso.datetime(), safe_to_report: z.literal(true),
});
// Soft per-session throttle (per server instance) on top of the client's motion gate, to protect AI credits.
const lastCheck = new Map<string, number>();
export type PhoneFrameResult = { status: 'throttled' | 'checked' | 'detected'; moose: boolean; confidence: number; reportId: string | null };
export const checkPhoneCameraFrame = createServerFn({ method: 'POST' }).middleware([requireSupabaseAuth]).inputValidator(frameSchema).handler(async ({ data, context }): Promise<PhoneFrameResult> => {
  const now = Date.now();
  if (now - (lastCheck.get(context.userId) ?? 0) < 4000) return { status: 'throttled', moose: false, confidence: 0, reportId: null };
  if (lastCheck.size > 5000) lastCheck.clear();
  lastCheck.set(context.userId, now);
  const time = Date.parse(data.observed_at);
  if (time > now + 60000 || time < now - 5 * 60000) throw new Error('The frame time is out of range.');
  const { stripJpegMetadata } = await import('./trailcam-image');
  let bytes: Uint8Array;
  try { bytes = stripJpegMetadata(Uint8Array.from(atob(data.image), c => c.charCodeAt(0))); } catch { throw new Error('Invalid camera frame.'); }
  const { checkPhoneFrame, savePhoneDetection } = await import('./phone-camera.server');
  const result = await checkPhoneFrame(bytes);
  if (!(result.moose_present && result.confidence >= .7)) return { status: 'checked', moose: false, confidence: result.moose_present ? result.confidence : 0, reportId: null };
  const reportId = await savePhoneDetection(context.userId, bytes, data, result);
  return { status: 'detected', moose: true, confidence: result.confidence, reportId };
});
