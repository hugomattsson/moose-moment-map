import { queryOptions } from '@tanstack/react-query';
import { getReports } from './reports.functions';
export const SIX_HOURS_MS = 6 * 60 * 60 * 1000;
export type Sighting = { id: string; created_at: string; observed_at: string; lat: number; lng: number; moose_count: number; status: string; bearing_deg: number | null; distance_band: string | null; moose_heading_deg: number | null; subject: string; source: string; trust_score: number; image_path: string | null; confirms_report_id?: string | null; observer_range_m?: number | null; observer_fov_deg?: number | null; road_camera_id?: string | null; road_camera_name?: string | null };
export function isVisibleReport(report: Pick<Sighting, 'status' | 'created_at'>, now: number) {
  const created = Date.parse(report.created_at);
  return report.status === 'active' && created > now - SIX_HOURS_MS && created <= now;
}
export const reportsOptions = () => queryOptions({ queryKey: ['reports', 'active'], queryFn: () => getReports(), staleTime: 30_000, retry: 1 });
