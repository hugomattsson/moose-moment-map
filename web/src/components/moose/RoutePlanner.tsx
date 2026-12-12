import { useEffect, useRef, useState } from 'react';
import { Crosshair, LoaderCircle, MapPin, Navigation, Search, X } from 'lucide-react';
import type { Coordinate } from '@/lib/moose-events';
import { searchDestinations, type Destination, type RoutePlan } from '@/lib/routing';

type Props = {
  position: Coordinate | null;
  route: RoutePlan | null;
  routeStart: Coordinate | null;
  destinationName: string;
  loading: boolean;
  error: string | null;
  choosingStart: boolean;
  onDestination: (destination: Destination) => void;
  onChooseStart: () => void;
  onUseLocation: () => void;
  onClear: () => void;
};

export function RoutePlanner({ position, route, routeStart, destinationName, loading, error, choosingStart, onDestination, onChooseStart, onUseLocation, onClear }: Props) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Destination[]>([]);
  const [searchError, setSearchError] = useState(false);
  const suppressSearch = useRef(false);

  useEffect(() => {
    if (suppressSearch.current) { suppressSearch.current = false; setResults([]); return; }
    const trimmed = query.trim();
    if (trimmed.length < 2) { setResults([]); setSearchError(false); return; }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      searchDestinations(trimmed, position, controller.signal)
        .then(destinations => { setResults(destinations); setSearchError(false); })
        .catch((reason: unknown) => {
          if (reason instanceof DOMException && reason.name === 'AbortError') return;
          setResults([]); setSearchError(true);
        });
    }, 300);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query, position]);

  function select(destination: Destination) {
    suppressSearch.current = true;
    setQuery(destination.name);
    setResults([]);
    setSearchError(false);
    onDestination(destination);
  }
  function clear() {
    suppressSearch.current = true;
    setQuery(''); setResults([]); setSearchError(false);
    onClear();
  }
  const unavailable = searchError || error === 'Routing unavailable';
  const needsStart = !!destinationName && !routeStart && !loading && !unavailable;

  return <section className="route-planner" aria-label="Plan a route">
    <div className="destination-field">
      <Search size={18} aria-hidden="true" />
      <label htmlFor="destination-search">Destination</label>
      <input id="destination-search" value={query} autoComplete="off" placeholder="Where are you going?" onChange={event => { suppressSearch.current = false; setQuery(event.target.value); }} />
      {loading ? <LoaderCircle className="route-spinner" size={18} aria-label="Finding route" /> : (query || route) && <button className="route-clear" aria-label="Clear route" onClick={clear}><X size={17} /></button>}
    </div>
    {results.length > 0 && <div className="destination-results">{results.map(destination => <button key={destination.id} onClick={() => select(destination)}><MapPin size={16} /><span><strong>{destination.name}</strong><small>{destination.detail}</small></span></button>)}</div>}
    {(route || routeStart || destinationName || unavailable || choosingStart) && <div className="route-summary">
      {route ? <><Navigation size={17} /><span><strong>{(route.distanceMetres / 1000).toFixed(1)} km · {Math.round(route.durationSeconds / 60)} min</strong><small>to {route.destinationName}</small></span></> : <span className="route-message" role="status">{unavailable ? 'Routing unavailable' : choosingStart ? 'Tap the map to set the start.' : needsStart ? 'Choose a start on the map or use your location.' : routeStart ? `Start selected · ${routeStart[1].toFixed(4)}, ${routeStart[0].toFixed(4)}` : loading ? 'Finding the best driving route…' : ''}</span>}
      <div className="route-start-actions">
        <button onClick={onChooseStart} aria-pressed={choosingStart}><MapPin size={14} />{routeStart ? 'Change start' : 'Choose start on map'}</button>
        {!routeStart && <button onClick={onUseLocation}><Crosshair size={14} />Use my location</button>}
      </div>
    </div>}
  </section>;
}
