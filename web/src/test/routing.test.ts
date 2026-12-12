import { afterEach, describe, expect, it, vi } from 'vitest';
import * as turf from '@turf/turf';
import { alongRouteHazards, fetchDrivingRoute, formatRouteDistance, routeHeading, searchDestinations } from '@/lib/routing';
import type { RiskRoad } from '@/lib/risk-roads';
import type { HistoricRiskRoad } from '@/lib/historic-risk';

const route = turf.lineString([[18, 59.37], [18.1, 59.37]]);
function live(id: string, line: ReturnType<typeof turf.lineString>): RiskRoad {
  return { id, eventId: `event-${id}`, name: 'Road 70', line, metres: 100, risk: 'high', age: 4, confidence: .8, demo: false };
}
function historical(id: string, line: ReturnType<typeof turf.lineString>): HistoricRiskRoad {
  return { id, name: 'Road 20', line, observationCount: 3, multiplier: 1.5, reason: 'September–November ×1.5' };
}

afterEach(() => vi.unstubAllGlobals());
describe('Routing', () => {
  it('orders every live and historical hazard by distance along the route', () => {
    const first = live('late', turf.lineString([[18.08, 59.369], [18.08, 59.371]]));
    const second = historical('history', turf.lineString([[18.05, 59.369], [18.05, 59.371]]));
    const third = live('early', turf.lineString([[18.02, 59.369], [18.02, 59.371]]));
    const hazards = alongRouteHazards(route, [first, third], [second]);
    expect(hazards.map(hazard => hazard.id)).toEqual(['early', 'history', 'late']);
    expect(hazards[1]!.kind).toBe('historical');
    expect(hazards[1]!.reason).toBe('September–November ×1.5');
  });
  it('includes hazards within 150 metres and excludes those farther away', () => {
    const near = historical('near', turf.lineString([[18.05, 59.37], [18.051, 59.37]]));
    const far = historical('far', turf.lineString([[18.05, 59.372], [18.051, 59.372]]));
    expect(alongRouteHazards(route, [], [near, far]).map(hazard => hazard.id)).toEqual(['near']);
  });
  it('uses the chosen route direction, including north as zero degrees', () => {
    expect(routeHeading(turf.lineString([[18, 59], [18, 59.1]]), [18.0001, 59.05])).toBeCloseTo(0, 0);
    expect(routeHeading(route, [18.05, 59.37])).toBeCloseTo(90, 0);
    expect(routeHeading(route, [18.05, 59.39])).toBeNull();
  });
  it('formats route distances as kilometres or metres', () => {
    expect(formatRouteDistance(3.42)).toBe('in 3.4 km');
    expect(formatRouteDistance(.42)).toBe('in 420 m');
  });
  it('requests five Photon results with a location bias', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ features: [{ geometry: { coordinates: [18.06, 59.33] }, properties: { osm_id: 5, name: 'Stockholm', country: 'Sweden' } }] }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const results = await searchDestinations('Stockholm', [18.03, 59.37], new AbortController().signal);
    expect(results[0]).toEqual({ id: '5', name: 'Stockholm', detail: 'Sweden', position: [18.06, 59.33] });
    const url = new URL(String(fetchMock.mock.calls[0]![0]));
    expect(url.origin + url.pathname).toBe('https://photon.komoot.io/api/');
    expect(url.searchParams.get('limit')).toBe('5');
    expect(url.searchParams.get('lat')).toBe('59.37');
  });
  it('uses the full OSRM GeoJSON driving route', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ routes: [{ geometry: { type: 'LineString', coordinates: [[18.03, 59.37], [18.06, 59.33]] }, distance: 5200, duration: 420 }] }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const result = await fetchDrivingRoute([18.03, 59.37], { id: '1', name: 'Stockholm', detail: '', position: [18.06, 59.33] }, new AbortController().signal);
    expect(result.distanceMetres).toBe(5200);
    expect(result.line.geometry.coordinates).toHaveLength(2);
    expect(String(fetchMock.mock.calls[0]![0])).toContain('overview=full&geometries=geojson');
  });
  it('reports provider failures as Routing unavailable', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', { status: 503 })));
    await expect(searchDestinations('Stockholm', null, new AbortController().signal)).rejects.toThrow('Routing unavailable');
  });
});
