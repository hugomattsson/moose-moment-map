import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';
import { historicAreaKey } from '@/lib/historic-observations';
import type { Bounds } from '@/lib/risk-roads';

const boundsSchema = z.object({
  swlat: z.coerce.number().min(-90).max(90),
  swlng: z.coerce.number().min(-180).max(180),
  nelat: z.coerce.number().min(-90).max(90),
  nelng: z.coerce.number().min(-180).max(180),
}).refine(value => value.nelat > value.swlat && value.nelng > value.swlng && value.nelat - value.swlat <= 30 && value.nelng - value.swlng <= 60);

export const Route = createFileRoute('/api/historic-observations')({
  server: { handlers: { GET: async ({ request }) => {
    const query = Object.fromEntries(new URL(request.url).searchParams);
    const parsed = boundsSchema.safeParse(query);
    if (!parsed.success) return Response.json({ error: 'Invalid map area' }, { status: 400 });
    const bounds: Bounds = [parsed.data.swlat, parsed.data.swlng, parsed.data.nelat, parsed.data.nelng];
    const areaKey = historicAreaKey(bounds, 9)!;
    try {
      const { getHistoricObservations } = await import('@/lib/historic-observations.server');
      const result = await getHistoricObservations(bounds, areaKey);
      return Response.json({ ...result, areaKey }, { headers: { 'Cache-Control': 'public, max-age=300' } });
    } catch {
      return Response.json({ error: 'Historical data unavailable', observations: [] }, { status: 503 });
    }
  } } },
});
