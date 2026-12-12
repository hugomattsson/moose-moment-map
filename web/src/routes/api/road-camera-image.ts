import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';

export const Route = createFileRoute('/api/road-camera-image')({
  server: { handlers: { GET: async ({ request }) => {
    const id = z.string().min(1).max(200).regex(/^[A-Za-z0-9_-]+$/).safeParse(new URL(request.url).searchParams.get('id'));
    if (!id.success) return Response.json({ error: 'Invalid camera' }, { status: 400 });
    try {
      const { getRoadCameraImage } = await import('@/lib/road-cameras.server');
      return Response.json(await getRoadCameraImage(id.data), { headers: { 'Cache-Control': 'private, max-age=60' } });
    } catch {
      return Response.json({ error: 'Camera image unavailable' }, { status: 503 });
    }
  } } },
});
