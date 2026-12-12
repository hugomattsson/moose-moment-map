import { describe, expect, it } from 'vitest';
import * as SunCalc from 'suncalc';
import * as turf from '@turf/turf';
import { buildHistoricRiskRoads, historicRiskFactors, historicRiskMapData } from '@/lib/historic-risk';
import type { HistoricObservation } from '@/lib/historic-observations';
import type { Road } from '@/lib/risk-roads';

const road: Road = { id: '70', name: 'Road 70', line: turf.lineString([[18.02, 59.37], [18.04, 59.37]]) };
function observation(id: number, lat = 59.3705, lng = 18.03): HistoricObservation {
  return { lat, lng, observed_at: `2025-09-0${id}T12:00:00.000Z`, source: 'GBIF', url: `https://www.gbif.org/occurrence/${id}` };
}

describe('Historical road risk', () => {
  it('requires at least three observations within 300 metres of a road', () => {
    expect(buildHistoricRiskRoads([observation(1), observation(2, 59.3706)], [road], Date.parse('2026-06-15T12:00:00Z'))).toHaveLength(0);
    const risks = buildHistoricRiskRoads([observation(1), observation(2, 59.3706), observation(3, 59.3694)], [road], Date.parse('2026-06-15T12:00:00Z'));
    expect(risks).toHaveLength(1);
    expect(risks[0]!.observationCount).toBe(3);
  });
  it('does not count a third observation beyond 300 metres', () => {
    expect(buildHistoricRiskRoads([observation(1), observation(2, 59.3706), observation(3, 59.375)], [road], Date.parse('2026-06-15T12:00:00Z'))).toHaveLength(0);
  });
  it('applies both 1.5 multipliers at sunset in September–November', () => {
    const sunset = SunCalc.getTimes(new Date('2026-09-15T12:00:00Z'), 59.37, 18.03).sunset;
    if (!sunset) throw new Error('Stockholm must have a sunset on this test date');
    const factors = historicRiskFactors([18.03, 59.37], sunset.getTime());
    expect(factors.multiplier).toBe(2.25);
    expect(factors.reason).toContain('Dusk/dawn ×1.5');
    expect(factors.reason).toContain('September–November ×1.5');
  });
  it('uses no seasonal or solar multiplier on a June midday', () => {
    const factors = historicRiskFactors([18.03, 59.37], Date.parse('2026-06-15T12:00:00Z'));
    expect(factors.multiplier).toBe(1);
    expect(factors.reason).toBe('Year-round historical pattern');
  });
  it('labels historical lines with their reason, never as live risk', () => {
    const risks = buildHistoricRiskRoads([observation(1), observation(2), observation(3)], [road], Date.parse('2026-10-15T12:00:00Z'));
    const feature = historicRiskMapData(risks).features[0]!;
    expect(feature.properties?.['label']).toBe('Historical moose area');
    expect(feature.properties?.['reason']).toContain('September–November');
    expect(feature.properties).not.toHaveProperty('eventId');
    expect(feature.properties).not.toHaveProperty('confidence');
  });
});
