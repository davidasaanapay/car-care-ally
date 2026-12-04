CREATE OR REPLACE FUNCTION public.public_shops(_ids uuid[] DEFAULT NULL)
RETURNS TABLE (id uuid, name text, slug text, description text, city text, state text, zip text, rating numeric, phone text, timezone text, business_type text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT s.id, s.name, s.slug, s.description, s.city, s.state, s.zip, s.rating, s.phone, s.timezone, s.business_type
  FROM public.shops s
  WHERE s.status = 'active' AND (_ids IS NULL OR s.id = ANY(_ids))
  ORDER BY s.name
$$;
REVOKE EXECUTE ON FUNCTION public.public_shops(uuid[]) FROM public;
GRANT EXECUTE ON FUNCTION public.public_shops(uuid[]) TO anon, authenticated, service_role;