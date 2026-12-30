import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.49.4";

const ALLOWED_ORIGINS = (Deno.env.get("ALLOWED_ORIGINS") || "")
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);

function buildCorsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get("Origin") || "";
  const allowOrigin =
    ALLOWED_ORIGINS.length === 0
      ? "*"
      : ALLOWED_ORIGINS.includes(origin)
        ? origin
        : ALLOWED_ORIGINS[0];
  const headers: Record<string, string> = {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
  };
  if (ALLOWED_ORIGINS.length > 0) {
    headers["Vary"] = "Origin";
  }
  return headers;
}

const VALID_ROLES = new Set([
  "MASTER",
  "COORDINADOR_RUTAS",
  "SUPERVISOR_FLOTA",
  "CONSULTA_ALMACEN",
]);

function jsonResponse(
  req: Request,
  body: Record<string, unknown>,
  status = 200
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...buildCorsHeaders(req),
      "Content-Type": "application/json; charset=utf-8",
    },
  });
}

async function mergeAppMetadataRole(
  supabaseAdmin: ReturnType<typeof createClient>,
  authUserId: string,
  rol: string
): Promise<Record<string, unknown>> {
  const { data, error } = await supabaseAdmin.auth.admin.getUserById(authUserId);
  if (error) {
    throw new Error(`Error leyendo metadatos de Auth: ${error.message}`);
  }
  const current =
    data?.user?.app_metadata && typeof data.user.app_metadata === "object"
      ? (data.user.app_metadata as Record<string, unknown>)
      : {};
  return { ...current, rol };
}

async function findAuthUserByEmail(
  supabaseAdmin: ReturnType<typeof createClient>,
  targetEmail: string
) {
  const norm = targetEmail.trim().toLowerCase();
  for (let page = 1; page <= 10; page++) {
    const { data, error } = await supabaseAdmin.auth.admin.listUsers({
      page,
      perPage: 200,
    });
    if (error) throw new Error(`Error consultando Supabase Auth: ${error.message}`);
    const users = data?.users ?? [];
    const found = users.find((u) => (u.email || "").trim().toLowerCase() === norm);
    if (found) return found;
    if (users.length < 200) break;
  }
  return null;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: buildCorsHeaders(req) });
  }
  if (req.method !== "POST") {
    return jsonResponse(req, { error: "Método no permitido. Usa POST." }, 405);
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !serviceRoleKey) {
      return jsonResponse(req, { error: "Faltan variables internas de Supabase en Edge Function." }, 500);
    }

    const authHeader = req.headers.get("Authorization") || "";
    const token = authHeader.replace(/^Bearer\s+/i, "").trim();
    if (!token) {
      return jsonResponse(req, { error: "Token de autenticación requerido." }, 401);
    }

    const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const { data: callerAuth, error: callerAuthErr } = await supabaseAdmin.auth.getUser(token);
    if (callerAuthErr || !callerAuth?.user) {
      return jsonResponse(req, { error: "Sesión inválida o expirada. Vuelve a iniciar sesión." }, 401);
    }

    const callerId = callerAuth.user.id;
    const payload = (await req.json()) as Record<string, unknown>;
    const action = String(payload.action || "").trim();

    // -------------------------------------------------------------------------
    // Action 1: Any active authenticated user resolves provisional password prompt
    // or records clave_cambiada_at after changing their own password in Auth
    // -------------------------------------------------------------------------
    if (action === "resolve_provisional_password") {
      const changed = Boolean(payload.changed);
      const { data: currentRow, error: curErr } = await supabaseAdmin
        .from("enr_usuarios")
        .select("*")
        .eq("auth_user_id", callerId)
        .maybeSingle();

      if (curErr || !currentRow) {
        return jsonResponse(req, { error: "Perfil de usuario no encontrado." }, 404);
      }
      if (!currentRow.activo) {
        return jsonResponse(req, { error: "Usuario inactivo." }, 403);
      }
      if (!changed && !currentRow.debe_cambiar_clave) {
        return jsonResponse(req, { ok: true, user: currentRow });
      }

      const nowIso = new Date().toISOString();
      const updatePatch: Record<string, unknown> = {
        debe_cambiar_clave: false,
        updated_at: nowIso,
      };
      if (changed) {
        updatePatch.clave_cambiada_at = nowIso;
      }

      const { data: updated, error: updErr } = await supabaseAdmin
        .from("enr_usuarios")
        .update(updatePatch)
        .eq("auth_user_id", callerId)
        .select("*")
        .single();

      if (updErr) {
        return jsonResponse(req, { error: `No se pudo actualizar estado de clave: ${updErr.message}` }, 400);
      }
      return jsonResponse(req, { ok: true, user: updated });
    }

    // -------------------------------------------------------------------------
    // Master-only actions: verify caller has active MASTER role in enr_usuarios
    // -------------------------------------------------------------------------
    const { data: callerProfile, error: profileErr } = await supabaseAdmin
      .from("enr_usuarios")
      .select("id, rol, activo")
      .eq("auth_user_id", callerId)
      .maybeSingle();

    if (profileErr || !callerProfile || !callerProfile.activo || callerProfile.rol !== "MASTER") {
      return jsonResponse(
        req,
        { error: "Acceso denegado: solo un usuario MASTER activo puede gestionar credenciales." },
        403
      );
    }

    // -------------------------------------------------------------------------
    // Action 2: Set / reset provisional password for an existing enr_usuarios row
    // -------------------------------------------------------------------------
    if (action === "set_provisional_password") {
      const userId = Number(payload.userId);
      const provisionalPassword = String(payload.provisionalPassword || "");

      if (!Number.isFinite(userId) || userId <= 0) {
        return jsonResponse(req, { error: "ID de usuario inválido." }, 400);
      }
      if (provisionalPassword.length < 8) {
        return jsonResponse(
          req,
          { error: "La contraseña provisional debe tener al menos 8 caracteres." },
          400
        );
      }

      const { data: targetRow, error: targetErr } = await supabaseAdmin
        .from("enr_usuarios")
        .select("*")
        .eq("id", userId)
        .maybeSingle();

      if (targetErr || !targetRow) {
        return jsonResponse(req, { error: "Usuario no encontrado en enr_usuarios." }, 404);
      }

      const email = String(targetRow.email || "").trim().toLowerCase();
      if (!email) {
        return jsonResponse(req, { error: "El usuario no tiene un correo corporativo registrado." }, 400);
      }

      let authUserId: string | null = targetRow.auth_user_id || null;
      if (!authUserId) {
        const existingAuth = await findAuthUserByEmail(supabaseAdmin, email);
        if (existingAuth) {
          authUserId = existingAuth.id;
        }
      }

      if (authUserId) {
        const mergedAppMetadata = await mergeAppMetadataRole(
          supabaseAdmin,
          authUserId,
          String(targetRow.rol)
        );
        const { error: updAuthErr } = await supabaseAdmin.auth.admin.updateUserById(authUserId, {
          email,
          password: provisionalPassword,
          email_confirm: true,
          app_metadata: mergedAppMetadata,
          ban_duration: targetRow.activo ? "none" : "876000h",
        });
        if (updAuthErr) {
          return jsonResponse(req, { error: `Error actualizando clave en Auth: ${updAuthErr.message}` }, 400);
        }
      } else {
        const { data: createdAuth, error: createAuthErr } =
          await supabaseAdmin.auth.admin.createUser({
            email,
            password: provisionalPassword,
            email_confirm: true,
            app_metadata: { rol: targetRow.rol },
            ban_duration: targetRow.activo ? "none" : "876000h",
          });
        if (createAuthErr || !createdAuth?.user) {
          return jsonResponse(
            req,
            { error: `Error creando cuenta en Auth: ${createAuthErr?.message || "desconocido"}` },
            400
          );
        }
        authUserId = createdAuth.user.id;
      }

      const { data: updatedRow, error: saveErr } = await supabaseAdmin
        .from("enr_usuarios")
        .update({
          auth_user_id: authUserId,
          debe_cambiar_clave: true,
          updated_at: new Date().toISOString(),
        })
        .eq("id", userId)
        .select("*")
        .single();

      if (saveErr) {
        return jsonResponse(req, { error: `Auth creado, pero falló enr_usuarios: ${saveErr.message}` }, 400);
      }

      return jsonResponse(req, {
        ok: true,
        user: updatedRow,
        authLinked: true,
        provisionalPasswordSet: true,
      });
    }

    // -------------------------------------------------------------------------
    // Action 3: Create or update user + optional provisional password in Auth
    // -------------------------------------------------------------------------
    if (action === "upsert_user_with_auth") {
      const id = payload.id ? Number(payload.id) : null;
      const username = String(payload.username || "").trim().toLowerCase();
      const nombre = String(payload.nombre || "").trim();
      const email = String(payload.email || "").trim().toLowerCase();
      const rol = String(payload.rol || "").trim();
      const activo = payload.activo !== undefined ? Boolean(payload.activo) : true;
      const provisionalPassword = String(payload.provisionalPassword || "");
      const modulosPermitidos = Array.isArray(payload.modulos_permitidos)
        ? payload.modulos_permitidos.map((m) => String(m))
        : null;

      if (!username || !nombre || !email) {
        return jsonResponse(req, { error: "Nombre, usuario y correo corporativo son obligatorios." }, 400);
      }
      if (!VALID_ROLES.has(rol)) {
        return jsonResponse(req, { error: `Rol inválido: ${rol}` }, 400);
      }
      if (provisionalPassword && provisionalPassword.length < 8) {
        return jsonResponse(
          req,
          { error: "La contraseña provisional debe tener al menos 8 caracteres." },
          400
        );
      }

      let existingRow: Record<string, unknown> | null = null;
      if (id) {
        const { data } = await supabaseAdmin
          .from("enr_usuarios")
          .select("*")
          .eq("id", id)
          .maybeSingle();
        existingRow = data as Record<string, unknown> | null;
      }

      let authUserId: string | null =
        (existingRow?.auth_user_id as string | null) ||
        (payload.auth_user_id ? String(payload.auth_user_id) : null);

      if (!authUserId) {
        const foundAuth = await findAuthUserByEmail(supabaseAdmin, email);
        if (foundAuth) authUserId = foundAuth.id;
      }

      let provisionalPasswordSet = false;
      const banDuration = activo ? "none" : "876000h";
      if (provisionalPassword) {
        if (authUserId) {
          const mergedAppMetadata = await mergeAppMetadataRole(supabaseAdmin, authUserId, rol);
          const { error: updAuthErr } = await supabaseAdmin.auth.admin.updateUserById(authUserId, {
            email,
            password: provisionalPassword,
            email_confirm: true,
            app_metadata: mergedAppMetadata,
            ban_duration: banDuration,
          });
          if (updAuthErr) {
            return jsonResponse(req, { error: `Error actualizando clave en Auth: ${updAuthErr.message}` }, 400);
          }
        } else {
          const { data: createdAuth, error: createAuthErr } =
            await supabaseAdmin.auth.admin.createUser({
              email,
              password: provisionalPassword,
              email_confirm: true,
              app_metadata: { rol },
              ban_duration: banDuration,
            });
          if (createAuthErr || !createdAuth?.user) {
            return jsonResponse(
              req,
              { error: `Error creando usuario en Auth: ${createAuthErr?.message || "desconocido"}` },
              400
            );
          }
          authUserId = createdAuth.user.id;
        }
        provisionalPasswordSet = true;
      } else if (authUserId) {
        // Keep Auth email, app_metadata.rol, and active/banned state in sync even without password reset
        const mergedAppMetadata = await mergeAppMetadataRole(supabaseAdmin, authUserId, rol);
        const { error: syncAuthErr } = await supabaseAdmin.auth.admin.updateUserById(authUserId, {
          email,
          email_confirm: true,
          app_metadata: mergedAppMetadata,
          ban_duration: banDuration,
        });
        if (syncAuthErr) {
          return jsonResponse(
            req,
            { error: `Error sincronizando cuenta en Auth: ${syncAuthErr.message}` },
            400
          );
        }
      }

      const rowPayload: Record<string, unknown> = {
        username,
        nombre,
        email,
        rol,
        activo,
        auth_user_id: authUserId,
        updated_at: new Date().toISOString(),
      };
      if (modulosPermitidos) {
        rowPayload.modulos_permitidos = modulosPermitidos;
      }
      if (provisionalPasswordSet) {
        rowPayload.debe_cambiar_clave = true;
      }

      const query = id
        ? supabaseAdmin.from("enr_usuarios").update(rowPayload).eq("id", id).select("*").single()
        : supabaseAdmin.from("enr_usuarios").insert(rowPayload).select("*").single();

      const { data: savedRow, error: saveErr } = await query;
      if (saveErr) {
        return jsonResponse(req, { error: `Error guardando perfil en enr_usuarios: ${saveErr.message}` }, 400);
      }

      return jsonResponse(req, {
        ok: true,
        user: savedRow,
        authLinked: Boolean(authUserId),
        provisionalPasswordSet,
      });
    }

    return jsonResponse(req, { error: `Acción no soportada: ${action}` }, 400);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return jsonResponse(req, { error: `Error interno en admin-manage-user: ${message}` }, 500);
  }
});
