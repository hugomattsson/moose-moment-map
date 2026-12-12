DROP POLICY report_images_public_read ON storage.objects;
CREATE POLICY report_images_public_read
ON storage.objects FOR SELECT TO anon
USING (
  bucket_id = 'report-images'
  AND EXISTS (
    SELECT 1 FROM public.reports r
    WHERE r.image_path = objects.name
      AND r.status = 'active' AND r.trust_score >= 0.2
      AND r.created_at > now() - interval '6 hours' AND r.created_at <= now()
      AND (
        r.road_camera_id IS NOT NULL
        OR (r.camera_id IS NULL AND r.road_camera_id IS NULL AND r.verification_status = 'verified' AND r.people_visible IS FALSE AND r.plates_visible IS FALSE)
      )
  )
);

DROP POLICY report_images_authenticated_read ON storage.objects;
CREATE POLICY report_images_authenticated_read
ON storage.objects FOR SELECT TO authenticated
USING (
  bucket_id = 'report-images'
  AND (
    (storage.foldername(name))[1] = (select auth.uid())::text
    OR EXISTS (
      SELECT 1 FROM public.reports r
      WHERE r.image_path = objects.name
        AND (
          (
            r.status = 'active' AND r.trust_score >= 0.2
            AND r.created_at > now() - interval '6 hours' AND r.created_at <= now()
            AND (
              r.road_camera_id IS NOT NULL
              OR (r.camera_id IS NULL AND r.road_camera_id IS NULL AND r.verification_status = 'verified' AND r.people_visible IS FALSE AND r.plates_visible IS FALSE)
            )
          )
          OR EXISTS (SELECT 1 FROM public.cameras c WHERE c.id = r.camera_id AND c.owner_id = (select auth.uid()))
        )
    )
  )
);
