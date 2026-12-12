import { describe, expect, it } from 'vitest';
import * as turf from '@turf/turf';
import { dedupeHistoricObservations, historicAreaKey, historicTileFresh, parseGbif, parseINaturalist, type HistoricObservation } from '@/lib/historic-observations';

const now = Date.parse('2026-12-12T12:00:00Z');
function observation(overrides: Partial<HistoricObservation> = {}): HistoricObservation {
  return { lat: 59.37, lng: 18.03, observed_at: '2026-10-01T12:00:00.000Z', source: 'iNaturalist', url: 'https://www.inaturalist.org/observations/1', ...overrides };
}

describe('Historical observation feed', () => {
  it('is disabled below zoom 9 and snaps eligible areas to cache tiles', () => {
    expect(historicAreaKey([59.31, 18.01, 59.39, 18.09], 8.99)).toBeNull();
    expect(historicAreaKey([59.31, 18.01, 59.39, 18.09], 9)).toBe('59.3,18.0,59.4,18.1');
  });
  it('refreshes a tile only after a full day', () => {
    const fetchedAt = new Date(now - 86399999).toISOString();
    expect(historicTileFresh(fetchedAt, now)).toBe(true);
    expect(historicTileFresh(new Date(now - 86400000).toISOString(), now)).toBe(false);
  });
  it('normalizes iNaturalist coordinates, dates, source and URL', () => {
    expect(parseINaturalist({ results: [{ id: 42, location: '59.37,18.03', time_observed_at: '2026-10-01T12:00:00Z' }] })).toEqual([{ lat: 59.37, lng: 18.03, observed_at: '2026-10-01T12:00:00.000Z', source: 'iNaturalist', source_observation_id: '42', url: 'https://www.inaturalist.org/observations/42' }]);
  });
  it('normalizes GBIF occurrences and rejects missing coordinates', () => {
    expect(parseGbif({ results: [{ key: 77, decimalLatitude: 59.37, decimalLongitude: 18.03, eventDate: '2025-09-01' }, { key: 78, eventDate: '2025-09-01' }] })).toEqual([{ lat: 59.37, lng: 18.03, observed_at: '2025-09-01T12:00:00.000Z', source: 'GBIF', source_observation_id: '77', url: 'https://www.gbif.org/occurrence/77' }]);
  });
  it('deduplicates observations within 50 metres on the same day', () => {
    const nearby = turf.destination([18.03, 59.37], .049, 90).geometry.coordinates;
    const result = dedupeHistoricObservations([observation(), observation({ lat: nearby[1]!, lng: nearby[0]!, source: 'GBIF', url: 'https://www.gbif.org/occurrence/2' })]);
    expect(result).toHaveLength(1);
  });
  it('keeps observations more than 50 metres apart or on different days', () => {
    const apart = turf.destination([18.03, 59.37], .051, 90).geometry.coordinates;
    expect(dedupeHistoricObservations([observation(), observation({ lat: apart[1]!, lng: apart[0]!, source: 'GBIF', url: 'https://www.gbif.org/occurrence/2' })])).toHaveLength(2);
    expect(dedupeHistoricObservations([observation(), observation({ observed_at: '2026-10-02T12:00:00.000Z', source: 'GBIF', url: 'https://www.gbif.org/occurrence/2' })])).toHaveLength(2);
  });
});
