-- Admin upload of a shared sponsor logo (sponsors who aren't on a player, e.g. a
-- home game sponsor). The file goes in the sponsors/ folder of the sponsor-logos
-- bucket, named after the sponsor, which is where the app already looks.
-- Reuses the 048 grant table keyed on the admin's own id and the 054 storage policies.

CREATE OR REPLACE FUNCTION public.admin_prepare_shared_sponsor_logo_upload(
  p_admin_id uuid,
  p_session_token text,
  p_sponsor_name text,
  p_file_ext text
)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_name text := trim(coalesce(p_sponsor_name, ''));
  v_ext text := lower(trim(coalesce(p_file_ext, '')));
  v_path text;
BEGIN
  PERFORM public.assert_graphics_admin(p_admin_id, p_session_token);

  IF v_name !~ '^[A-Za-z0-9 &-]{1,80}$' THEN
    RAISE EXCEPTION 'Sponsor name can only use letters, numbers, spaces, & and -';
  END IF;

  IF v_ext = 'jpeg' THEN
    v_ext := 'jpg';
  END IF;
  IF v_ext NOT IN ('jpg', 'png', 'webp', 'gif') THEN
    RAISE EXCEPTION 'Unsupported image type';
  END IF;

  v_path := 'sponsors/' || v_name || '.' || v_ext;

  DELETE FROM public.sponsor_logo_upload_grants WHERE player_id = p_admin_id;
  INSERT INTO public.sponsor_logo_upload_grants (player_id, storage_path, expires_at)
  VALUES (p_admin_id, v_path, now() + interval '10 minutes');

  RETURN json_build_object('path', v_path);
END;
$$;

GRANT EXECUTE ON FUNCTION public.admin_prepare_shared_sponsor_logo_upload(uuid, text, text, text) TO anon, authenticated;
