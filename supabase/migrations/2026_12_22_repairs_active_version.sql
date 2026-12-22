-- 2026-12-22: "huella" de la lista de reparaciones activas.
-- La Bandeja y el Taller piden /api/repairs?active=true cada 15 s y casi
-- siempre llega igual (~650 equipos, ~0.6 MB). Con esta función el servidor
-- pregunta primero a Supabase un hash de 32 caracteres; si coincide con el
-- ETag del navegador responde 304 y no baja la lista. Así baja el egress de
-- Supabase sin cambiar lo que muestra la app.
--
-- Los estados y el filtro de bóveda deben ser los mismos que en
-- src/app/api/repairs/route.ts (los estados de ?active=true y el anti-join con
-- boveda_equipos). p_tecnico usa ILIKE igual que el filtro ?tecnico=.

CREATE OR REPLACE FUNCTION public.repairs_active_version(p_tecnico text DEFAULT NULL)
RETURNS text
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT md5(
    coalesce(string_agg(md5(row_to_json(r)::text), ',' ORDER BY r.id), '')
    || ':' || count(*)::text
  )
  FROM public.repairs r
  WHERE r.status IN ('En chequeo', 'En reparación', 'Listo para entregar', 'No se pudo reparar', 'Entregado a recepción')
    AND NOT EXISTS (SELECT 1 FROM public.boveda_equipos b WHERE b.repair_id = r.id)
    AND (p_tecnico IS NULL OR r.tecnico ILIKE p_tecnico);
$$;

-- Solo el servidor (service_role) la usa.
REVOKE ALL ON FUNCTION public.repairs_active_version(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.repairs_active_version(text) TO service_role;
