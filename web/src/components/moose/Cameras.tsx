import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Camera, KeyRound } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  listCameras,
  registerCamera,
  setCameraActive,
} from "@/lib/cameras.functions";
import type { Observer } from "@/lib/report-capture";
import { useAnonSession, SessionRetry } from "@/lib/use-anon-session";
import { CameraOnboarding } from "./camera-onboarding/CameraOnboarding";
import ObserverMap from "./ObserverMap";

export default function Cameras() {
  const { session, status } = useAnonSession();
  const [name, setName] = useState("");
  const [observer, setObserver] = useState<Observer | null>(null);
  const [bearing, setBearing] = useState(0);
  const [fov, setFov] = useState(50);
  const [range, setRange] = useState(100);
  const [publicLocation, setPublicLocation] = useState(false);
  const [token, setToken] = useState("");
  const [copied, setCopied] = useState(false);

  const get = useServerFn(listCameras);
  const create = useServerFn(registerCamera);
  const toggle = useServerFn(setCameraActive);
  const client = useQueryClient();

  const query = useQuery({
    queryKey: ["my-cameras", session?.user.id],
    queryFn: () => get(),
    enabled: status === "ready",
    retry: false,
  });

  const save = useMutation({
    mutationFn: create,
    onSuccess: (result) => {
      setToken(result.token);
      setName("");
      void client.invalidateQueries({ queryKey: ["my-cameras", session?.user.id] });
    },
  });

  const active = useMutation({
    mutationFn: toggle,
    onSuccess: () =>
      void client.invalidateQueries({ queryKey: ["my-cameras", session?.user.id] }),
  });

  return (
    <main className="mx-auto w-full max-w-7xl px-4 py-7 sm:px-6 lg:px-8">
      <div className="mb-6 flex flex-col gap-3">
        <Link
          to="/"
          className="inline-flex w-fit items-center gap-2 text-xs font-medium text-muted-foreground transition-colors hover:text-primary"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to live map
        </Link>

        <div className="flex flex-col gap-2 md:flex-row md:items-end md:justify-between">
          <div>
            <div className="eyebrow">
              <Camera className="h-4 w-4" /> CAMERA ONBOARDING
            </div>
            <h1 className="mt-2 font-display text-3xl font-bold tracking-tight text-foreground sm:text-4xl">
              Calibrate a camera onto the satellite map.
            </h1>
            <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
              Upload a phone photo taken at your camera to auto-extract GPS, compass
              heading, and lens field of view, then fine-tune its coverage cone live.
            </p>
          </div>
        </div>
      </div>

      <Tabs defaultValue="onboarding" className="w-full">
        <TabsList className="mb-5">
          <TabsTrigger value="onboarding" className="gap-1.5">
            <Camera className="h-3.5 w-3.5" />
            Camera Onboarding
          </TabsTrigger>
          <TabsTrigger value="cloud-ingest" className="gap-1.5">
            <KeyRound className="h-3.5 w-3.5" />
            Cloud Ingest Tokens
          </TabsTrigger>
        </TabsList>

        <TabsContent value="onboarding" className="mt-0">
          <CameraOnboarding />
        </TabsContent>

        <TabsContent value="cloud-ingest" className="mt-0">
          <div className="cameras-page !p-0">
            <p className="mb-2 text-sm text-muted-foreground">
              Register and manage only your own cameras. Private locations are
              rounded to a 500 m grid in public reports.
            </p>
            <p className="capture-note mb-4">
              Cameras are linked to this browser. Clearing browser data or using
              another browser may lose access.
            </p>
            <SessionRetry />
            <div className="camera-columns">
              <section className="camera-register">
                <h2>Register a cloud ingest camera</h2>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (observer && status === "ready") {
                      save.mutate({
                        data: {
                          name,
                          lat: observer.lat,
                          lng: observer.lng,
                          bearing_deg: bearing,
                          fov_deg: fov,
                          range_m: range,
                          is_public_location: publicLocation,
                        },
                      });
                    }
                  }}
                >
                  <label>
                    Camera name
                    <input
                      required
                      maxLength={80}
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                    />
                  </label>
                  <p className="capture-note">
                    Tap the map or drag the marker to place your camera. The cone
                    shows its field of view.
                  </p>
                  <ObserverMap
                    observer={observer}
                    bearing={bearing}
                    fov={fov}
                    range={range}
                    onChange={setObserver}
                  />
                  <div className="camera-numbers">
                    <label>
                      Direction (degrees)
                      <input
                        type="number"
                        min={0}
                        max={359}
                        value={bearing}
                        onChange={(e) => setBearing(Number(e.target.value))}
                      />
                    </label>
                    <label>
                      Field of view (degrees)
                      <input
                        type="number"
                        min={10}
                        max={160}
                        value={fov}
                        onChange={(e) => setFov(Number(e.target.value))}
                      />
                    </label>
                    <label>
                      Range (metres)
                      <input
                        type="number"
                        min={10}
                        max={500}
                        value={range}
                        onChange={(e) => setRange(Number(e.target.value))}
                      />
                    </label>
                  </div>
                  <label className="safe-confirm">
                    <input
                      type="checkbox"
                      checked={publicLocation}
                      onChange={(e) => setPublicLocation(e.target.checked)}
                    />
                    Allow exact camera location in public observations
                  </label>
                  <p className="capture-note">
                    Camera photos stay owner-only. Metadata is removed on ingestion.
                  </p>
                  <button
                    className="primary-button"
                    disabled={!observer || status !== "ready" || save.isPending}
                  >
                    {status === "connecting"
                      ? "Connecting…"
                      : save.isPending
                        ? "Registering…"
                        : "Register camera"}
                  </button>
                  {save.error && (
                    <p role="alert">
                      Could not register this camera. Please check the details and
                      try again.
                    </p>
                  )}
                </form>
                {token && (
                  <section className="camera-token">
                    <h3>Camera registered — save your token</h3>
                    <p>
                      This token is shown once. Keep it secret; anyone with it can
                      send images for your camera.
                    </p>
                    <label>
                      Ingest token
                      <input readOnly value={token} />
                    </label>
                    <button
                      className="secondary-button"
                      onClick={() =>
                        void navigator.clipboard
                          .writeText(token)
                          .then(() => setCopied(true))
                      }
                    >
                      {copied ? "Copied" : "Copy token"}
                    </button>
                    <p>
                      Send a multipart POST to{" "}
                      <code>/api/public/trailcam-ingest</code> with fields{" "}
                      <code>token</code> and <code>image</code> (JPEG, max 10 MB).
                    </p>
                    <p>
                      For published cameras:{" "}
                      <code>
                        https://moose-moment-map.lovable.app/api/public/trailcam-ingest
                      </code>
                    </p>
                  </section>
                )}
              </section>
              <section className="camera-list">
                <h2>Your cameras</h2>
                {status !== "ready" ? (
                  <p>
                    {status === "connecting"
                      ? "Connecting…"
                      : "Connect this browser to load cameras."}
                  </p>
                ) : query.isPending ? (
                  <p>Loading cameras…</p>
                ) : query.isError ? (
                  <p role="alert">Cameras could not load. Please refresh.</p>
                ) : query.data?.cameras.length === 0 ? (
                  <div className="empty-sightings">
                    <Camera size={35} />
                    <h3>No cameras yet</h3>
                    <p>Place your first camera on the map.</p>
                  </div>
                ) : (
                  query.data?.cameras.map((camera) => (
                    <article key={camera.id}>
                      <Camera />
                      <h3>{camera.name}</h3>
                      <p>
                        {camera.is_public_location
                          ? "Public location"
                          : "Private · 500 m public grid"}{" "}
                        · {camera.active ? "Active" : "Paused"}
                      </p>
                      <small>
                        {camera.bearing_deg}° direction · {camera.fov_deg}° field of
                        view · {camera.range_m} m range
                      </small>
                      <button
                        className="secondary-button"
                        disabled={status !== "ready" || active.isPending}
                        onClick={() =>
                          active.mutate({
                            data: { id: camera.id, active: !camera.active },
                          })
                        }
                      >
                        {camera.active ? "Pause camera" : "Activate camera"}
                      </button>
                    </article>
                  ))
                )}
                {active.error && (
                  <p role="alert">Camera could not be updated.</p>
                )}
              </section>
            </div>
          </div>
        </TabsContent>
      </Tabs>
    </main>
  );
}
