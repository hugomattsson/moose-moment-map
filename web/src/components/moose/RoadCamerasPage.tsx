import { getRouteApi, Link } from '@tanstack/react-router';
import { Camera, ChevronLeft, ChevronRight, RefreshCw, Search } from 'lucide-react';
import { filterRoadCameraDirectory } from '@/lib/road-camera-directory';
import { useRoadCameras } from './useRoadCameras';
import { RoadCameraDetails } from './RoadCameraDetails';

const route = getRouteApi('/road-cameras');
const PAGE_SIZE = 24;

export default function RoadCamerasPage() {
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const feed = useRoadCameras(true);
  const status = search.status === 'active' || search.status === 'inactive' ? search.status : 'all';
  const filtered = filterRoadCameraDirectory(feed.cameras, search.q ?? '', status);
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const page = Math.max(1, Math.min(pages, Math.floor(Number.isFinite(search.page) ? search.page ?? 1 : 1)));
  const visible = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const selected = feed.cameras.find(camera => camera.id === search.camera);
  return <main className="road-camera-page">
    <div className="road-directory-heading"><div><span className="eyebrow">A VIEW OF THE ROAD AHEAD</span><h1>Road cameras</h1><p>Explore Trafikverket’s cameras across Sweden. Choose a camera to see its latest image and wildlife AI check.</p></div><Link to="/cameras" className="secondary-button">Manage trail cameras <ChevronRight size={17} /></Link></div>
    <p className="road-directory-notice">Camera images are snapshots, not live video. No wildlife detected never means a road is safe.</p>
    <div className="road-directory-controls">
      <label className="road-directory-search"><Search size={18} /><span className="sr-only">Search road cameras</span><input type="search" placeholder="Search by camera name or road…" value={search.q ?? ''} onChange={event => void navigate({ search: prev => ({ ...prev, q: event.target.value || undefined, page: undefined }), replace: true })} /></label>
      <label>Camera status<select value={status} onChange={event => void navigate({ search: prev => ({ ...prev, status: event.target.value, page: undefined }) })}><option value="all">All cameras</option><option value="active">Active cameras</option><option value="inactive">Inactive cameras</option></select></label>
      <button className="secondary-button" disabled={feed.isFetching} onClick={() => void feed.refetch()}><RefreshCw size={17} />{feed.isFetching ? 'Loading cameras…' : 'Refresh cameras'}</button>
    </div>
    {feed.isPending ? <p role="status">Loading road cameras…</p> : feed.isError ? <div className="road-directory-empty" role="alert"><h2>Road cameras unavailable</h2><p>Please try refreshing. The live map is still available.</p><Link to="/" className="secondary-button">Open live map</Link></div> : <>
      <p className="road-directory-count" role="status">{filtered.length} cameras{search.q ? ` matching “${search.q}”` : ''} · Camera feed refreshed hourly</p>
      <div className={`road-directory-layout${selected ? ' has-selection' : ''}`}>
        <div>
          {visible.length ? <div className="road-directory-grid">{visible.map(camera => <button key={camera.id} className="road-directory-card" aria-pressed={camera.id === selected?.id} onClick={() => void navigate({ search: prev => ({ ...prev, camera: camera.id }) })}>
            <span className="road-directory-card-top"><Camera size={22} /><span>{camera.active ? 'Active' : 'Inactive'}</span></span>
            <h2>{camera.name}</h2><p>{camera.last_ai_checked_at ? camera.last_ai_wildlife_present ? 'Wildlife detected by AI' : 'AI checked · no moose detected' : 'Not yet checked by AI'}</p><span className="road-directory-card-action">View camera <ChevronRight size={16} /></span>
          </button>)}</div> : <div className="road-directory-empty"><h2>No cameras found</h2><p>Try another name or choose a different camera status.</p></div>}
          {pages > 1 && <nav className="road-directory-pagination" aria-label="Camera pages"><button className="secondary-button" disabled={page === 1} onClick={() => void navigate({ search: prev => ({ ...prev, page: page - 1 }) })}><ChevronLeft size={17} />Previous</button><span>Page {page} of {pages}</span><button className="secondary-button" disabled={page === pages} onClick={() => void navigate({ search: prev => ({ ...prev, page: page + 1 }) })}>Next<ChevronRight size={17} /></button></nav>}
        </div>
        {selected && <aside className="road-directory-selection"><RoadCameraDetails camera={selected} now={Date.now()} onClose={() => void navigate({ search: prev => ({ ...prev, camera: undefined }) })} /><Link to="/" search={{ lat: selected.lat, lng: selected.lng }} className="secondary-button">View location on live map <ChevronRight size={17} /></Link></aside>}
      </div>
      {search.camera && !selected && <p role="status">This camera is no longer available. Choose another camera.</p>}
    </>}
    <footer className="road-directory-footer">Camera data and images: Trafikverket. AI checks cover selected cameras near wildlife risk, not every camera.</footer>
  </main>;
}