import { z } from 'zod';
export const reportSchema = z.object({
  position_source: z.enum(['device','exif','manual','unknown']).default('unknown'), id: z.uuid(), lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180), accuracy_m: z.number().nonnegative().nullable(), observed_at: z.iso.datetime(),
  bearing_deg: z.number().min(0).lt(360).nullable(), bearing_source: z.enum(['device','exif','manual','none']),
  distance_band: z.enum(['lt25','25_75','75_150','gt150']).nullable(), moose_heading_deg: z.number().min(0).lt(360).nullable(), moose_count: z.number().int().min(1).max(3),
  source: z.enum(['photo','quick']), subject: z.enum(['moose','place']), image_path: z.string().nullable(), safe_to_report: z.literal(true),
}).superRefine((data, ctx) => {
  if (data.source === 'quick' && (data.subject !== 'place' || data.bearing_source !== 'none' || data.bearing_deg !== null || data.image_path !== null || data.distance_band !== null || data.moose_heading_deg !== null)) ctx.addIssue({ code: 'custom', message: 'Quick reports contain only the position.', path: ['source'] });
  if (data.source === 'photo' && !data.image_path) ctx.addIssue({ code: 'custom', message: 'A prepared photo is required.', path: ['image_path'] });
  if ((data.bearing_source === 'none') !== (data.bearing_deg === null)) ctx.addIssue({ code: 'custom', message: 'Direction and its source must agree.', path: ['bearing_source'] });
});
