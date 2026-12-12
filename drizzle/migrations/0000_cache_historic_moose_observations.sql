CREATE TABLE public.historic_observations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  area_key text NOT NULL,
  source text NOT NULL CHECK (source IN ('iNaturalist', 'GBIF')),
  source_observation_id text NOT NULL,
  lat double precision NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng double precision NOT NULL CHECK (lng BETWEEN -180 AND 180),
  observed_at timestamptz NOT NULL,
  url text NOT NULL,
  fetched_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (area_key, source, source_observation_id)
);
GRANT SELECT ON public.historic_observations TO anon, authenticated;
GRANT ALL ON public.historic_observations TO service_role;
ALTER TABLE public.historic_observations ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Historical observations are public read-only"
ON public.historic_observations FOR SELECT TO anon, authenticated
USING (true);
CREATE INDEX historic_observations_area_key_idx ON public.historic_observations (area_key);
CREATE INDEX historic_observations_coordinates_idx ON public.historic_observations (lat, lng);
CREATE INDEX historic_observations_observed_at_idx ON public.historic_observations (observed_at DESC);

CREATE TABLE public.historic_observation_tiles (
  area_key text PRIMARY KEY,
  fetched_at timestamptz NOT NULL
);
GRANT ALL ON public.historic_observation_tiles TO service_role;
ALTER TABLE public.historic_observation_tiles ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.claim_historic_observation_tile(_area_key text, _claimed_at timestamptz)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  INSERT INTO public.historic_observation_tiles (area_key, fetched_at)
  VALUES (_area_key, _claimed_at)
  ON CONFLICT (area_key) DO UPDATE
    SET fetched_at = EXCLUDED.fetched_at
    WHERE public.historic_observation_tiles.fetched_at <= _claimed_at - interval '1 day'
  RETURNING true
$$;
REVOKE EXECUTE ON FUNCTION public.claim_historic_observation_tile(text, timestamptz) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_historic_observation_tile(text, timestamptz) TO service_role;
