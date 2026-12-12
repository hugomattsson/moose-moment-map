import * as maplibre from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';

// Imported only by the lazily loaded browser maps. Vite serves the native worker explicitly.
maplibre.setWorkerUrl(workerUrl);
export const mapLibrary = maplibre;
export const OPEN_MAP_STYLE = 'https://tiles.openfreemap.org/styles/liberty';
export const mapColors = { forest: '#eeb45f', warning: '#eeb45f', location: '#3685e7', high: '#d83d35', medium: '#ee8b32', low: '#f3ce48', paper: '#101b22', historyBlue: '#304c9b', historyIndigo: '#4b4ba8', historyPurple: '#7250b5', historyBright: '#9a6bd0', historyLabel: '#c6a5ee' };
