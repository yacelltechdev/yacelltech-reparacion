import { NextResponse } from 'next/server';
import { supabase } from '@/lib/db';
import { createHash } from 'crypto';

// Compara el If-None-Match del navegador con nuestro ETag (acepta W/ y listas).
function etagMatches(ifNoneMatch: string | null, etag: string) {
  if (!ifNoneMatch) return false;
  return ifNoneMatch
    .split(',')
    .map(t => t.trim().replace(/^W\//, ''))
    .some(t => t === etag || t === '*');
}

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const q       = searchParams.get("q")?.trim() || "";
    const status  = searchParams.get("status") || "";
    const tecnico = searchParams.get("tecnico") || "";
    const desde          = searchParams.get("desde") || "";
    const hasta          = searchParams.get("hasta") || "";
    const despachoDesde  = searchParams.get("despacho_desde") || "";
    const despachoHasta  = searchParams.get("despacho_hasta") || "";
    const active         = searchParams.get("active") === "true";
    const includeArchived = searchParams.get("include_archived") === "true";
    const page    = Math.max(1, parseInt(searchParams.get("page") || "1"));
    const limit   = parseInt(searchParams.get("limit") || "0");

    const countOnly = searchParams.get("count_only") === "true";

    // 2026-12-22: la Bandeja (?active=true) y el Taller (?active=true&tecnico=X)
    // piden la lista cada 15 s y casi siempre llega igual. Antes de bajarla
    // de Supabase preguntamos su "huella" (función repairs_active_version,
    // ver supabase/migrations/2026_12_22_repairs_active_version.sql). Si el
    // navegador ya tiene esa versión respondemos 304 sin tocar la tabla.
    // Si la función no existe o falla, seguimos como antes.
    let versionEtag: string | null = null;
    let listVersion: string | null = null;
    const isPlainActiveList = active && !countOnly && !includeArchived && limit <= 0
      && !q && !status && !desde && !hasta && !despachoDesde && !despachoHasta;
    if (isPlainActiveList) {
      const { data: version, error: versionError } = await supabase
        .rpc('repairs_active_version', { p_tecnico: tecnico.trim() || null });
      if (!versionError && typeof version === 'string' && version) {
        listVersion = version;
        versionEtag = `"v-${version}"`;
        // Encabezado propio (src/lib/versioned-fetch.ts): en producción el
        // If-None-Match nunca coincidía (Vercel maneja el ETag por su cuenta).
        if (req.headers.get('x-repairs-version') === version) {
          return new NextResponse(null, {
            status: 204,
            headers: { 'Cache-Control': 'private, no-store', 'X-Repairs-Version': version },
          });
        }
        if (etagMatches(req.headers.get('if-none-match'), versionEtag)) {
          return new NextResponse(null, {
            status: 304,
            headers: { 'Cache-Control': 'private, no-cache', ETag: versionEtag },
          });
        }
      } else if (versionError) {
        console.warn('[repairs] repairs_active_version falló, bajo la lista completa:', versionError.message);
      }
    }

    // 2026-12-13: los equipos archivados en la bóveda se excluyen con un
    // anti-join en la misma consulta (boveda_equipos.repair_id → repairs.id),
    // en vez de bajar toda la tabla boveda_equipos en cada llamada y mandar la
    // lista de ids en la URL. Si el anti-join falla, se usa el método anterior.
    const buildQuery = (antiJoin: boolean, excludeIds: number[] = []) => {
      const embed = !includeArchived && antiJoin ? ', boveda_equipos(id)' : '';
      let query = countOnly
        ? supabase.from('repairs').select(`id${embed}`, { count: 'exact', head: true })
        : supabase.from('repairs').select(`*${embed}`, limit > 0 ? { count: 'exact' } : undefined);

      if (active) {
        query = query.in('status', ["En chequeo", "En reparación", "Listo para entregar", "No se pudo reparar", "Entregado a recepción"]);
      }

      // Excluir por defecto los repairs archivados en la bóveda. Para incluirlos
      // (ej. desde la página de archivar o auditoría), pasar include_archived=true.
      // El opt-out es explícito: por seguridad, ningún endpoint existente ve
      // bóveda sin pedirlo.
      if (!includeArchived) {
        if (antiJoin) {
          query = query.is('boveda_equipos', null);
        } else if (excludeIds.length > 0) {
          // defensivo: si la bóveda está vacía, no aplicamos filtro
          // (PostgREST no acepta IN vacío).
          query = query.not('id', 'in', `(${excludeIds.join(',')})`);
        }
      }
      if (q) {
        query = query.or(`codigo.ilike.%${q}%,cliente.ilike.%${q}%,telefono.ilike.%${q}%,modelo.ilike.%${q}%,marca.ilike.%${q}%,serie.ilike.%${q}%`);
      }
      if (status)        query = query.eq('status', status);
      if (tecnico)       query = query.ilike('tecnico', tecnico.trim());
      if (desde)         query = query.gte('fecha', desde);
      if (hasta)         query = query.lte('fecha', hasta + 'T23:59:59');
      if (despachoDesde) query = query.gte('fecha_despacho', despachoDesde);
      if (despachoHasta) query = query.lte('fecha_despacho', despachoHasta + 'T23:59:59');

      query = query.order('id', { ascending: false });

      if (limit > 0 && !countOnly) {
        const from = (page - 1) * limit;
        query = query.range(from, from + limit - 1);
      }
      return query;
    };

    let result = await buildQuery(true);
    if (result.error && !includeArchived) {
      console.warn('[repairs] anti-join con boveda_equipos falló, uso el método anterior:', result.error.message);
      const { data: bovedaIds } = await supabase.from('boveda_equipos').select('repair_id');
      const ids = (bovedaIds || []).map((b: any) => b.repair_id);
      result = await buildQuery(false, ids);
    }
    const { data, count, error } = result;
    if (error) throw error;

    // Solo el número, sin filas: para badges y contadores.
    if (countOnly) return NextResponse.json({ total: count ?? 0 });

    const formatted = (data || []).map(({ boveda_equipos: _boveda, ...r }: any) => ({
      ...r,
      checklist:         r.checklist         ? JSON.parse(r.checklist)         : null,
      patronArray:       r.patronArray        ? JSON.parse(r.patronArray)        : [],
      cargosAdicionales: r.cargosAdicionales  ? JSON.parse(r.cargosAdicionales)  : [],
    }));

    // 2026-12-16: la Bandeja pide esta lista cada 15 s y casi siempre llega
    // igual (~600 equipos, ~0.5 MB). Con ETag el navegador manda If-None-Match
    // y, si nada cambió, respondemos 304 sin cuerpo. Así baja el tráfico de
    // salida de Vercel (Fast Origin Transfer) sin cambiar cómo se ve la app.
    const body = JSON.stringify(limit > 0 ? { data: formatted, total: count } : formatted);
    const etag = versionEtag ?? `"${createHash('sha1').update(body).digest('base64url')}"`;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'Cache-Control': 'private, no-cache',
      ETag: etag,
    };
    if (listVersion) headers['X-Repairs-Version'] = listVersion;
    if (etagMatches(req.headers.get('if-none-match'), etag)) {
      return new NextResponse(null, { status: 304, headers });
    }
    return new NextResponse(body, { status: 200, headers });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const r = await req.json();

    if (r.cedula) {
      const cleanCedula = r.cedula.replace(/\D/g, '') || r.cedula.trim().toLowerCase();
      if (cleanCedula) {
        const { data: bloqueado } = await supabase
          .from('clientes_bloqueados')
          .select('motivo')
          .eq('cedula', cleanCedula)
          .maybeSingle();

        if (bloqueado) {
          return NextResponse.json(
            { error: `El cliente con cédula "${r.cedula}" está bloqueado del sistema.` },
            { status: 403 }
          );
        }
      }
    }

    // Generar código secuencial REP-00001, REP-00002, ...
    const { data: last } = await supabase
      .from('repairs')
      .select('codigo')
      .like('codigo', 'REP-%')
      .order('id', { ascending: false })
      .limit(1)
      .single();

    const lastNum = last?.codigo ? parseInt(last.codigo.replace('REP-', ''), 10) : 0;
    const codigo = `REP-${(lastNum + 1).toString().padStart(5, '0')}`;

    const { data, error } = await supabase
      .from('repairs')
      .insert({
        codigo, cliente: r.cliente, cedula: r.cedula, telefono: r.telefono,
        marca: r.marca, modelo: r.modelo, color: r.color, serie: r.serie, sintoma: r.sintoma,
        costo: r.costo, claveTexto: r.claveTexto, tipoClave: r.tipoClave,
        tipoPantalla: r.tipoPantalla ?? null,
        trabajoARealizar: r.trabajoARealizar ?? null,
        status: r.status, tecnico: r.tecnico, estadoInicial: r.estadoInicial,
        observacion: r.observacion, fecha: r.fecha,
        fecha_despacho: r.fecha_despacho ?? null,
        checklist:         JSON.stringify(r.checklist),
        patronArray:       JSON.stringify(r.patronArray),
        cargosAdicionales: JSON.stringify(r.cargosAdicionales || []),
      })
      .select('id')
      .single();

    if (error) throw error;

    // Avanzar turno de técnico (rotación Oscar → Freddy → Carlos → Oscar)
    await supabase.rpc('increment_tecnico_turno');

    return NextResponse.json({ id: data.id, codigo });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
