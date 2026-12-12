import { createFileRoute } from '@tanstack/react-router';

export const Route = createFileRoute('/api/public/check-road-cameras')({
  server: { handlers: { POST: async ({ request }) => {
    const { authenticateCronRequest } = await import('@/integrations/supabase/cron-auth');
    const denied = await authenticateCronRequest(request);
    if (denied) return denied;
    const leaseToken = crypto.randomUUID();
    try {
      const { claimRoadCameraAiJob, runRoadCameraAiJob } = await import('@/lib/road-camera-ai.server');
      const claimed = await claimRoadCameraAiJob(leaseToken, new Date().toISOString());
      if (!claimed) return Response.json({ claimed: false, reason: 'Already running or paused' });
      return Response.json(await runRoadCameraAiJob(leaseToken));
    } catch {
      return Response.json({ error: 'Camera job failed' }, { status: 500 });
    }
  } } },
});
