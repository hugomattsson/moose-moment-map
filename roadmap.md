# MooseWall
- [x] Build map, onboarding, report placeholder and about pages.
- [x] Set up Cloud reports, future cameras, image storage and realtime.
- [x] Add installable app manifest and icons.
- [x] Verify map interactions, onboarding and Cloud access rules.
- [x] Use silent anonymous browser sessions; no profiles or visible account screens.

## Reporting flow
- [x] Build safety, camera/EXIF capture and optional details with editable map.
- [x] Add metadata-free upload, validated report save, confirmation and centered map return.
- [x] Remove email forms and the password-reset page.
- [x] Test safety, metadata selection, image sanitization and report flow.

## Smart map
- [x] Add tested client-side observation fusion, drift, movement and expiry.
- [x] Add cached visible-area roads and risk stretches.
- [x] Add event layers, photos and warning sheet with realtime updates.
- [x] Add hands-free drive mode and 60 km/h road simulation.
- [x] Verify unit rules and desktop/mobile map behaviour.

- [ ] Confirm public Overpass availability from the published app: this preview’s browser requests timed out; controlled road-response checks pass and the map handles unavailable coverage.

## Verification and cameras
- [x] Add secure AI verification and server-controlled trust rules.
- [x] Add safe linked event confirmations and driver trust filtering.
- [x] Add camera registration and token-authenticated ingestion with private-location protection.
- [x] Test verification, access rules, confirmations, and camera privacy.
- [x] Apply owner-only camera registration and management (no admin approval).

- [ ] Publish these changes so the automatic image-insert callback reaches the new verification endpoint; inline report and camera verification passed in preview.

## Silent browser sessions
- [x] Remove visible account screens and use one silent session provider.
- [x] Verify fresh-browser quick/photo reports, independent event confirmation, camera isolation, and retry without losing details.

## MapLibre migration
- [x] Replace live and observer maps with OpenFreeMap Liberty, preserving worker and reporting logic.
- [x] Verify vector layers, gestures, heading-following drive mode, editable observer position, and incoming satellite calibration map.
- [x] Remove Leaflet dependencies and update architecture rules.
- [x] Answer MegaDetector hosting question: existing Python inference needs separate hosting; detector changes were not requested.

- [x] Found and opened the MooseWall workspace project read-only.
- [x] Adapt the map migration to the incoming web/ repository layout and restore preview.

## Hosted build dependencies
- [x] Declare web dependencies at the root so Vite and test types resolve during hosted checks.
- [x] Verify a clean installation resolves Vite and both type libraries; hosted checks report build OK and all 69 tests pass.
- [x] Fix the subsequent publishing failure by explicitly declaring @turf/distance and GeoJSON types in both packages; check builds and rerun all 69 tests.

## MooseWall visual redesign
- [x] Match MooseWall’s palette, type, navigation, cards, and controls across all pages without changing features.
- [x] Verify six desktop/mobile pages, reporting safety, camera tabs, map layers, drive overlays, all 69 tests, and the actual publishing command.
- [x] Fix the publishing-output check discovered during redesign by promoting successful web/dist output to root dist in both build commands.

## Historical risk and routes
- [x] Add daily-tiled Cloud caching for real iNaturalist and GBIF moose observations.
- [x] Add the off-by-default historical heatmap, high-risk road zones, seasonal and solar multipliers, and attribution without mixing history into live sightings.
- [x] Add Photon destination search, OSRM routes, route-ordered hazard panels, and failure handling.
- [x] Make drive mode and 60 km/h simulation follow a chosen route.
- [x] Test data separation, caching and normalization rules, risk calculations, route ordering, and browser flows.
- [x] Fetch real observations successfully and verify the second area request uses the daily cache; controlled browser road/route data makes interactions repeatable.

## Trafikverket road cameras
- [x] Add and verify a separate road-camera directory with search, camera details and navigation, preserving the existing map toggle.
- [x] Add a server-only Trafikverket camera feed with hourly Cloud caching and a Road cameras map toggle.
- [x] Add private latest-image storage and camera details with attribution and AI-check status.
- [x] Add a five-minute bounded AI job for active cameras near historical or live risk, skipping unchanged images and never lowering risk on no detection.
- [x] Create trusted trailcam reports at confidence 0.7 or above and link them to the road camera.
- [x] Test hourly caching, camera privacy, eligibility bounds, unchanged-image skipping, report thresholds, scheduling, and browser flows.
- [x] Verify real feed caching, signed private images, five real AI checks, zero false reports on no detection, and zero candidates for unchanged images on the next run.

## Map starting location
- [x] Center the initial live map on the visitor’s location, preserve explicit report/shared positions, and verify denied-location fallback.
