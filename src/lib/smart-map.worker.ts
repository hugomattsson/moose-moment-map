import { buildMooseEvents } from './moose-events';
import { buildRiskRoads } from './risk-roads';
import type { Sighting } from './reports';
import type { Road } from './risk-roads';
self.onmessage = (message: MessageEvent<{sequence:number;reports:Sighting[];roads:Road[];now:number}>) => {
  try { const events=buildMooseEvents(message.data.reports,message.data.now); self.postMessage({sequence:message.data.sequence,events,risks:buildRiskRoads(events,message.data.roads),error:null}); }
  catch { self.postMessage({sequence:message.data.sequence,events:[],risks:[],error:'Estimates are unavailable. Please refresh the map.'}); }
};
