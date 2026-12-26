-- 2026-12-26: piezas que el código usa y no existían en la base.
--
-- 1. Tabla config (clave/valor). La usan:
--    - /api/config/[key]  (GET lee, PATCH hace upsert de {key, value})
--    - /api/tecnico-turno (lee tecnico_turno_index y rota Oscar/Freddy/Carlos)
-- 2. Función increment_tecnico_turno(): /api/repairs POST la llama por rpc
--    después de crear cada reparación.
-- 3. RLS y permisos de mcp_audit_logs (la tabla la crea
--    2026_11_08_mcp_audit_logs.sql; aplicar ese archivo ANTES que este).
--
-- Se puede correr más de una vez: no borra ni cambia datos que ya existan.
-- Todo lo usa solo el servidor con service_role, igual que el resto de tablas
-- (RLS activo y sin políticas para anon/authenticated).

-- 1. config ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.config (
  key   text PRIMARY KEY,
  value text
);

ALTER TABLE public.config ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.config FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.config TO service_role;

-- Valores iniciales. ON CONFLICT DO NOTHING: si ya existen, no se tocan.
-- tecnico_diagnostico_enabled = 'false' mantiene lo que la app hace hoy
-- (sin la tabla, la app recibe null y lo trata como apagado).
INSERT INTO public.config (key, value) VALUES
  ('tecnico_turno_index', '0'),
  ('tecnico_diagnostico_enabled', 'false')
ON CONFLICT (key) DO NOTHING;

-- 2. increment_tecnico_turno() -----------------------------------------------
-- Suma 1 al índice en una sola sentencia (seguro si se crean dos reparaciones
-- a la vez). La app hace índice % 3, así que el número puede crecer sin límite.
-- Si la fila no existe la crea con 1; si el valor no es un número, vuelve a 1.
CREATE OR REPLACE FUNCTION public.increment_tecnico_turno()
RETURNS void
LANGUAGE sql
SET search_path = public
AS $$
  INSERT INTO public.config AS c (key, value)
  VALUES ('tecnico_turno_index', '1')
  ON CONFLICT (key) DO UPDATE
    SET value = CASE
      WHEN c.value ~ '^[0-9]{1,18}$' THEN (c.value::bigint + 1)::text
      ELSE '1'
    END;
$$;

REVOKE ALL ON FUNCTION public.increment_tecnico_turno() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.increment_tecnico_turno() TO service_role;

-- 3. mcp_audit_logs: mismo trato que las demás tablas -------------------------
DO $$
BEGIN
  IF to_regclass('public.mcp_audit_logs') IS NOT NULL THEN
    ALTER TABLE public.mcp_audit_logs ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON TABLE public.mcp_audit_logs FROM anon, authenticated;
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.mcp_audit_logs TO service_role;
    GRANT USAGE, SELECT ON SEQUENCE public.mcp_audit_logs_id_seq TO service_role;
  ELSE
    RAISE NOTICE 'mcp_audit_logs no existe: aplica primero 2026_11_08_mcp_audit_logs.sql';
  END IF;
END $$;
