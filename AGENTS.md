<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database.** Do not add or edit `supabase/migrations/` or `drizzle/`.
  Ask Lovable to change the schema.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `get_connector_setup_url` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.
<!-- LOVABLE:END -->

## App architecture
- Use MooseWall consistently for visible branding, metadata and installable-app names; preserve existing URLs and storage identifiers to avoid breaking integrations and returning-user preferences.
- Keep Detector requests on its hardcoded API base with a read-only address display; environment overrides and user edits must not redirect detection requests.
- Keep visual styling aligned with MooseWall through shared midnight/amber semantic tokens, Inter/Space Grotesk typography and small-radius controls; preserve distinct safety-risk colors and feature logic.
- Keep MapLibre and react-map-gl/maplibre imports in lazy browser maps behind ClientOnly; configure its Vite worker URL before map creation and use the keyless OpenFreeMap Liberty style.
- Render geographic overlays as GeoJSON sources/layers, with accessible event and draggable observer markers; retain the existing calculation worker and rotate the drive camera with travel heading.
- Use the MapGeoJSON wrappers for Source and Layer so editor data-* annotations never enter MapLibre's validated style objects.
- Keep the web app under web/ and delegate root lifecycle scripts there; this preserves the external backend layout while letting the preview run the existing Vite configuration.
- Copy successful web build output to the root dist/ directory in both build scripts; publishing checks and deployment read that root directory.
- Declare the web app's runtime and build dependencies in the root package as well as web/; hosted checks resolve tools and type libraries from the root installation.
- Read public sightings with a publishable-key server function and explicit safe projections; never expose camera ingest tokens.
- Keep recent sightings in TanStack Query and invalidate through a cleaned-up, debounced realtime subscription; expiry is derived from timestamps.
- Keep installability manifest-only without service workers because offline use is not required.
- Never seed fabricated wildlife sightings. Report writes require a Cloud session, created silently via anonymous sign-in; the app never shows login UI. Validate server input; trust and ownership are server-controlled.
- Share attributed wildlife context figures and source links through WildlifeStats so About and onboarding stay consistent.

- Keep report capture and direction rules in report-capture; canvas-export photos before Cloud upload to remove metadata and bound dimensions.
- Gate every report action on safe-stop/passenger confirmation; capture permissions only from a safe user gesture.
- Keep the smart-map probability and risk rules in client-safe Turf modules, calculated in a dedicated web worker so 20 m grids do not block map interactions.
- Cache bounded Overpass road queries by snapped visible area in TanStack Query; expose missing coverage and never treat unavailable roads as a safe route.
- Keep drive-demo observations in component memory, labeled simulation-only and separate from Cloud writes; activate audio and location from the setup gesture.
- Confidence is a transparent heuristic, not a calibrated probability; preserve the summed-grid 80% area rather than claiming cone intersections guarantee a precise location.
- New verification and trail-camera endpoints are TanStack server routes, not new Edge Functions, because this app uses the modern stack.
- Keep AI verification server-only with the typed Gateway SDK; durable per-report jobs claim once and never automatically replay failed or ambiguous inference.
- Recompute trust in database triggers using independent reporters; ordinary clients cannot insert reports or change trust and verification fields.
- Round private camera report coordinates before storage, suppress exact bearings and keep all camera photos private to avoid public location leakage.
- Camera ingest tokens are generated server-side, stored only as SHA-256 hashes and displayed once to their browser-session owner.
- Mount AnonSessionProvider once in the root; share session readiness and retry feedback without per-page auth subscriptions so ownership remains per browser.
- Gate linked event confirmations on a safe-stop/passenger gesture, authenticated ownership checks and at most one confirmation per reporter and target report.
- Keep historical iNaturalist/GBIF observations in a separately typed daily tile cache and purple map layers; never pass them into the live-report worker or sighting counts. Keep Photon/OSRM routing failures isolated from map availability.
- Keep Trafikverket credentials, camera refreshes, private image downloads and the five-minute AI job server-only; use hourly feed caching, atomic job leases, at most 30 eligible cameras, and per-photo attempt markers so unchanged or failed images are not replayed. No detection never lowers risk.
- Keep the road-camera directory separate from trail-camera management; reuse the existing feed query and private-image details, fetching images only for the selected camera to avoid bulk downloads.
- Resolve initial map views through map-start: explicit shared/report centers override device location, and unavailable location falls back to a broad manual-exploration view rather than camera coverage.
