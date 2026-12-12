import { createFileRoute } from '@tanstack/react-router';

export const Route = createFileRoute('/api/road-cameras')({
  server: { handlers: { GET: async () => {
    try {
      const { getRoadCameraFeed } = await import('@/lib/road-cameras.server');
      const result = await getRoadCameraFeed();
      return Response.json(result, { headers: { 'Cache-Control': 'public, max-age=60' } });
    } catch {
      return Response.json({ error: 'Road cameras unavailable', cameras: [] }, { status: 503 });
    }
  } } },
});
