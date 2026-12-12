import type { Coordinate } from './moose-events';

// Shared report/camera links take priority over automatic device positioning.
export function mapStartView(explicitCenter: [number, number] | null, devicePosition: Coordinate | null = null) {
  if (explicitCenter) return { latitude: explicitCenter[0], longitude: explicitCenter[1], zoom: 15 };
  if (devicePosition) return { latitude: devicePosition[1], longitude: devicePosition[0], zoom: 14 };
  return { latitude: 62, longitude: 15, zoom: 5 };
}