-- Update the Skupy invoice defaults only. Leave historical invoices and
-- customer addresses intact. Safe to repeat after the relocation.
DO $move$
DECLARE
  new_address constant text := 'Ruko JPO Tanah Abang (deretan ekspedisi), Jl. K.H. Mas Mansyur No. 38J, RT 01/RW 07, Kebon Kacang, Tanah Abang, Jakarta Pusat, DKI Jakarta 10240';
  old_location constant text := '\mlontar\s+atas[\s,.]*(no(mor)?[\s.:]*)?111\M';
BEGIN
  UPDATE public.settings
     SET address = new_address, updated_at = now()
   WHERE id = 1 AND name ~* '\mskupy\M'
     AND address ~* old_location;

  UPDATE public.store_locations
     SET address = new_address, updated_at = now()
   WHERE deleted_at IS NULL AND is_active
     AND coalesce(nullif(btrim(store_name), ''), location_name) ~* '\mskupy\M'
     AND address ~* old_location;
END
$move$;
