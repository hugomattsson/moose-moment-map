CREATE TABLE public.road_cameras (
  id text PRIMARY KEY,
  name text NOT NULL,
  lat double precision NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng double precision NOT NULL CHECK (lng BETWEEN -180 AND 180),
  bearing_deg double precision,
  photo_url text,
  photo_time timestamptz,
  active boolean NOT NULL DEFAULT true,
  fetched_at timestamptz NOT NULL DEFAULT now(),
  image_path text,
  image_photo_time timestamptz,
  ai_attempt_photo_time timestamptz,
  last_job_seen_at timestamptz,
  last_ai_checked_at timestamptz,
  last_ai_confidence double precision CHECK (last_ai_confidence BETWEEN 0 AND 1),
  last_ai_wildlife_present boolean,
  last_ai_species text,
  last_ai_status text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.road_cameras TO anon, authenticated;
GRANT ALL ON public.road_cameras TO service_role;
ALTER TABLE public.road_cameras ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Road cameras are public read-only"
ON public.road_cameras FOR SELECT TO anon, authenticated
USING (true);
CREATE INDEX road_cameras_active_idx ON public.road_cameras (active);
CREATE INDEX road_cameras_coordinates_idx ON public.road_cameras (lat, lng);
CREATE INDEX road_cameras_job_order_idx ON public.road_cameras (last_job_seen_at ASC NULLS FIRST, id);

CREATE TABLE public.road_camera_feed_state (
  id text PRIMARY KEY,
  fetched_at timestamptz NOT NULL
);
GRANT ALL ON public.road_camera_feed_state TO service_role;
ALTER TABLE public.road_camera_feed_state ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.road_camera_job_state (
  id text PRIMARY KEY,
  status text NOT NULL CHECK (status IN ('active', 'rate_limited', 'paused')),
  pause_reason text,
  resume_at timestamptz,
  lease_token uuid,
  lease_until timestamptz,
  last_run_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.road_camera_job_state TO service_role;
ALTER TABLE public.road_camera_job_state ENABLE ROW LEVEL SECURITY;
INSERT INTO public.road_camera_job_state (id, status) VALUES ('road-camera-ai', 'active');

ALTER TABLE public.reports ADD COLUMN road_camera_id text REFERENCES public.road_cameras(id);
CREATE INDEX reports_road_camera_id_idx ON public.reports (road_camera_id);
CREATE UNIQUE INDEX reports_road_camera_image_unique_idx ON public.reports (road_camera_id, image_path) WHERE road_camera_id IS NOT NULL AND image_path IS NOT NULL;
COMMENT ON COLUMN public.reports.road_camera_id IS 'Trafikverket road camera that supplied this AI-detected trailcam report.';

CREATE OR REPLACE FUNCTION public.claim_road_camera_feed(_now timestamptz)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  INSERT INTO public.road_camera_feed_state (id, fetched_at)
  VALUES ('trafikverket', _now)
  ON CONFLICT (id) DO UPDATE
    SET fetched_at = EXCLUDED.fetched_at
    WHERE public.road_camera_feed_state.fetched_at <= _now - interval '1 hour'
  RETURNING true
$$;
REVOKE EXECUTE ON FUNCTION public.claim_road_camera_feed(timestamptz) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_road_camera_feed(timestamptz) TO service_role;

CREATE OR REPLACE FUNCTION public.claim_road_camera_ai_job(_token uuid, _now timestamptz)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE public.road_camera_job_state
  SET status = 'active', pause_reason = NULL, resume_at = NULL,
      lease_token = _token, lease_until = _now + interval '15 minutes',
      last_run_at = _now, updated_at = _now
  WHERE id = 'road-camera-ai'
    AND (status = 'active' OR (status = 'rate_limited' AND resume_at <= _now))
    AND (lease_until IS NULL OR lease_until <= _now)
  RETURNING true
$$;
REVOKE EXECUTE ON FUNCTION public.claim_road_camera_ai_job(uuid, timestamptz) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_road_camera_ai_job(uuid, timestamptz) TO service_role;
