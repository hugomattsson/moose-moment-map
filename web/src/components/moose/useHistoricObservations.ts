import { useQuery } from '@tanstack/react-query';
import { historicObservationSchema, type HistoricObservation } from '@/lib/historic-observations';
import { z } from 'zod';

const responseSchema = z.object({
  observations: z.array(historicObservationSchema),
  sourcesFailed: z.array(z.string()).optional(),
});

async function fetchHistoricObservations(areaKey: string, signal: AbortSignal): Promise<HistoricObservation[]> {
  const [swlat, swlng, nelat, nelng] = areaKey.split(',');
  const response = await fetch(`/api/historic-observations?${new URLSearchParams({ swlat: swlat!, swlng: swlng!, nelat: nelat!, nelng: nelng! })}`, { signal });
  const value: unknown = await response.json().catch(() => null);
  if (!response.ok) throw new Error('Historical data unavailable');
  return responseSchema.parse(value).observations;
}

export function useHistoricObservations(areaKey: string | null, enabled: boolean) {
  const query = useQuery({
    queryKey: ['historic-observations', areaKey],
    enabled: enabled && !!areaKey,
    queryFn: ({ signal }) => fetchHistoricObservations(areaKey!, signal),
    staleTime: 24 * 60 * 60 * 1000,
    gcTime: 24 * 60 * 60 * 1000,
    retry: false,
  });
  return { ...query, observations: query.data ?? [] };
}
