import { describe, expect, it } from 'vitest';
import * as turf from '@turf/turf';
import { eventMapData, headingCone } from '@/lib/map-layers';
import type { MooseEvent } from '@/lib/moose-events';

describe('map geometry adapter', () => {
  it('keeps unknown headings empty and preserves north as a real heading', () => {
    expect(headingCone([18, 59], null).features).toHaveLength(0);
    const cone = headingCone([18, 59], 0).features[0]!;
    expect(turf.booleanPointInPolygon(turf.destination([18, 59], .05, 0), cone)).toBe(true);
    expect(turf.booleanPointInPolygon(turf.destination([18, 59], .05, 90), cone)).toBe(false);
    expect(turf.booleanPointInPolygon(turf.destination([18, 59], .08, 0), cone)).toBe(false);
  });

  it('uses the camera range and field of view without changing coordinates', () => {
    const cone = headingCone([18, 59], 90, 200, 60).features[0]!;
    expect(turf.booleanPointInPolygon(turf.destination([18, 59], .15, 115), cone)).toBe(true);
    expect(turf.booleanPointInPolygon(turf.destination([18, 59], .15, 125), cone)).toBe(false);
    expect(turf.booleanPointInPolygon(turf.destination([18, 59], .21, 90), cone)).toBe(false);
  });

  it('preserves the calculated event area and generates a northward movement arrow', () => {
    const area = turf.circle([18, 59], .1);
    const event: MooseEvent = { id:'event', reports:[], position:[18,59], area, baseRadius:100, radius:100, age:5, confidence:.8, triangulated:0, heading:0, speed:50, latest:0, probabilityMass:.8, demo:false };
    const data = eventMapData([event], []);
    expect(data.uncertainty.features[0]?.geometry).toBe(area.geometry);
    expect(data.arrows[0]?.heading).toBe(0);
    expect(data.arrows[0]!.position[1]).toBeGreaterThan(59);
    expect(data.arrows[0]!.position[0]).toBeCloseTo(18);
  });
});