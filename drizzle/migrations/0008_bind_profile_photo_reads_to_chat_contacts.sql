ALTER POLICY "contacts read profile photos" ON storage.objects TO authenticated USING (
  bucket_id = 'profile-photos'
  AND (SELECT auth.uid()) IS NOT NULL
  AND (
    (storage.foldername(name))[1] = (SELECT auth.uid())::text
    OR EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.avatar_path = storage.objects.name
        AND (storage.foldername(storage.objects.name))[1] = p.id::text
        AND EXISTS (
          SELECT 1 FROM public.conversations c
          WHERE (c.user_a = (SELECT auth.uid()) AND c.user_b = p.id)
             OR (c.user_b = (SELECT auth.uid()) AND c.user_a = p.id)
        )
    )
  )
);