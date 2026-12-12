import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { roadCameraSchema } from '@/lib/road-cameras';

async function fetchRoadCameras(signal: AbortSignal) {
  const response = await fetch('/api/road-cameras', { signal });
  const value: unknown = await response.json().catch(() => null);
  if (!response.ok) throw new Error('Road cameras unavailable');
  return z.object({
    cameras: z.array(roadCameraSchema),
    aiJob: z.object({ status: z.string(), reason: z.string().nullable() }).optional(),
  }).parse(value);
}

export function useRoadCameras(enabled: boolean) {
  const query = useQuery({
    queryKey: ['trafikverket-road-cameras'], enabled,
    queryFn: ({ signal }) => fetchRoadCameras(signal),
    staleTime: 60 * 60 * 1000, gcTime: 2 * 60 * 60 * 1000, retry: false,
  });
  return { ...query, cameras: query.data?.cameras ?? [], aiJob: query.data?.aiJob };
}
