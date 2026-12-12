import { describe, expect, it } from 'vitest';
import { mapStartView } from '@/lib/map-start';

describe('Live map starting view', () => {
  it('starts near the device rather than the fixed camera perimeter', () => {
    expect(mapStartView(null, [18.0686, 59.3293])).toEqual({ latitude: 59.3293, longitude: 18.0686, zoom: 14 });
  });
  it('preserves report and camera links instead of replacing them with device location', () => {
    expect(mapStartView([57.7, 11.9], [18.0686, 59.3293])).toEqual({ latitude: 57.7, longitude: 11.9, zoom: 15 });
  });
  it('offers a broad Sweden view when location is unavailable', () => {
    expect(mapStartView(null)).toEqual({ latitude: 62, longitude: 15, zoom: 5 });
  });
});