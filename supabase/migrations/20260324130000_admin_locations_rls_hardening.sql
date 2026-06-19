-- Harden admin_locations read policy: restrict by cidade_id instead of USING (true)
-- Only masters can see all locations; other users only see locations in their own city.

DROP POLICY IF EXISTS "admin_loc_read_city" ON public.admin_locations;

CREATE POLICY "admin_loc_read_city" ON public.admin_locations
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM public.usuarios me
      WHERE me.id = auth.uid()
        AND (me.tipo = 'master' OR me.cidade_id = admin_locations.cidade_id)
    )
  );
