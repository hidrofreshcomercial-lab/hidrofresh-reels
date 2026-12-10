import { env, notificar, sb, waDescargarMedia, waEnviarMenu, waEnviarTexto, waMarcarLeido } from "./_shared/comun.ts";
import { responder } from "./_shared/agente.ts";
// wa-webhook v17: entiende notas de voz, fotos y PDF (IA gratis vía ia-router).
// v16: dos cerebros — los mensajes del cotizador ("master") los responde solo cotizador-wa.
// v15: el botón del menú se llama "Nuestros productos" y acompaña siempre los mensajes que piden datos.
// v14: "tienes menú", "ver opciones", etc. muestran siempre el menú con botones.
// v13: la IA del asistente pasa por ia-router (solo modelos gratis, USD 0).
// v12: si el mensaje trae "ref HF-<id>" (botón de WhatsApp de los correos), lo vincula al prospecto,
// lo marca como "respondió" y avisa a Miguel; cualquier contacto nuevo también genera aviso.

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void };

const VERIFY_TOKEN = env("WA_VERIFY_TOKEN");
const APP_SECRET = env("WA_APP_SECRET");
const ESPERA_MS = 4000;

Deno.serve(async (req) => {
  if (req.method === "GET") {
    const u = new URL(req.url);
    if (VERIFY_TOKEN && u.searchParams.get("hub.mode") === "subscribe" && u.searchParams.get("hub.verify_token") === VERIFY_TOKEN) {
      return new Response(u.searchParams.get("hub.challenge") ?? "", { status: 200 });
    }
    return new Response("forbidden", { status: 403 });
  }
  if (req.method !== "POST") return new Response("ok");

  const raw = await req.text();
  if (APP_SECRET && !(await firmaValida(raw, req.headers.get("x-hub-signature-256")))) {
    return new Response("firma inválida", { status: 401 });
  }

  let body: any;
  try { body = JSON.parse(raw); } catch { return new Response("ok"); }
  EdgeRuntime.waitUntil(procesar(body).catch((e) => console.error("procesar", e)));
  return new Response("ok");
});

async function firmaValida(raw: string, header: string | null) {
  if (!header?.startsWith("sha256=")) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(APP_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(raw)));
  const hex = [...sig].map((b) => b.toString(16).padStart(2, "0")).join("");
  const esperado = header.slice(7);
  if (hex.length !== esperado.length) return false;
  let diff = 0;
  for (let i = 0; i < hex.length; i++) diff |= hex.charCodeAt(i) ^ esperado.charCodeAt(i);
  return diff === 0;
}

async function procesar(body: any) {
  for (const entry of body.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const v = change.value ?? {};
      for (const st of v.statuses ?? []) {
        await sb.from("wa_mensajes").update({ estado: st.status }).eq("wamid", st.id);
      }
      for (const msg of v.messages ?? []) {
        const perfil = (v.contacts ?? []).find((c: any) => c.wa_id === msg.from)?.profile?.name;
        await manejarMensaje(msg, perfil);
      }
    }
  }
}

function extraerTexto(msg: any): { tipo: string; texto: string; media_id?: string } {
  switch (msg.type) {
    case "text": return { tipo: "text", texto: msg.text?.body ?? "" };
    case "image": return { tipo: "image", texto: `[Foto]${msg.image?.caption ? " " + msg.image.caption : ""}`, media_id: msg.image?.id };
    case "video": return { tipo: "video", texto: `[Video]${msg.video?.caption ? " " + msg.video.caption : ""}`, media_id: msg.video?.id };
    case "audio": return { tipo: "audio", texto: "[Nota de voz]", media_id: msg.audio?.id };
    case "document": return { tipo: "document", texto: `[Documento: ${msg.document?.filename ?? "archivo"}]${msg.document?.caption ? " " + msg.document.caption : ""}`, media_id: msg.document?.id };
    case "location": return { tipo: "location", texto: `[Ubicación: ${msg.location?.name ?? ""} ${msg.location?.address ?? ""} (${msg.location?.latitude}, ${msg.location?.longitude})]` };
    case "interactive": {
      const op = msg.interactive?.list_reply?.title ?? msg.interactive?.button_reply?.title ?? "";
      return { tipo: "menu", texto: op ? `[Menú] ${op}` : "" };
    }
    case "button": return { tipo: "text", texto: msg.button?.text ?? "" };
    case "sticker": return { tipo: "sticker", texto: "[Sticker]" };
    case "reaction": return { tipo: "reaction", texto: "" };
    default: return { tipo: msg.type ?? "otro", texto: `[${msg.type}]` };
  }
}

// v12: el botón de WhatsApp de los correos manda "ref HF-<id del prospecto>"
async function vincularProspecto(c: any, id: number, texto: string, perfil?: string) {
  const { data: p } = await sb.from("prospectos").select("id,empresa,contacto,correo,comuna,agente,respondio_en,nota").eq("id", id).maybeSingle();
  if (!p) { await notificar(`🆕 Nuevo contacto WhatsApp — ${perfil || "+" + c.telefono}`, texto, 4, c.id); return; }
  const upd: Record<string, string> = { tema: `prospecto (${p.agente ?? "agente"}): respondió el correo` };
  if (!c.empresa && p.empresa) upd.empresa = p.empresa;
  if (!c.nombre && p.contacto) upd.nombre = p.contacto;
  if (!c.correo && p.correo) upd.correo = p.correo;
  if (!c.comuna && p.comuna) upd.comuna = p.comuna;
  await sb.from("wa_contactos").update(upd).eq("id", c.id);
  Object.assign(c, upd);
  const ahora = new Date().toISOString(), hoy = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
  const nota = `${hoy} · Escribió por WhatsApp al asistente (+${c.telefono}): ${texto.slice(0, 200)}` + (p.nota ? "\n" + p.nota : "");
  await sb.from("prospectos").update(p.respondio_en ? { nota, actualizado_en: ahora } : { respondio_en: ahora, estado: "Seguimiento", nota, actualizado_en: ahora }).eq("id", p.id);
  await notificar(`📩 ${p.empresa} respondió tu correo por WhatsApp`,
    `${texto}\n${p.contacto ? p.contacto + " · " : ""}${p.comuna ?? ""}${p.agente ? " · agente " + p.agente : ""}\nEl asistente ya le está respondiendo; tómalo cuando quieras.`, 5, c.id);
}

async function manejarMensaje(msg: any, perfil?: string) {
  const telefono = msg.from as string;
  const { tipo, texto: texto0, media_id } = extraerTexto(msg);
  let texto = texto0;
  if (!texto) return;

  let { data: c } = await sb.from("wa_contactos").select("*").eq("telefono", telefono).maybeSingle();
  if (!c) {
    const ins = await sb.from("wa_contactos").insert({ telefono, nombre_perfil: perfil }).select("*").single();
    c = ins.data;
    if (!c) c = (await sb.from("wa_contactos").select("*").eq("telefono", telefono).single()).data;
  }

  const { data: guardado, error } = await sb.from("wa_mensajes")
    .insert({ contacto_id: c.id, wamid: msg.id, direccion: "in", autor: "cliente", tipo, texto, media_id })
    .select("id").single();
  if (error) return;

  // v16: notas de voz, fotos y PDF → la IA gratis (ia-router, modo medios) los transcribe o describe, y el agente responde sobre eso
  if (media_id && ["audio", "image", "document"].includes(tipo)) {
    const leido = await interpretarMedio(media_id, tipo, msg);
    if (leido) {
      texto = `${texto0}\n${leido}`;
      await sb.from("wa_mensajes").update({ texto }).eq("id", guardado.id);
    }
  }

  const esNuevo = !c.ultimo_msg_cliente;
  const inicio = !c.ultimo_msg_cliente || Date.now() - new Date(c.ultimo_msg_cliente).getTime() > 12 * 3600000;
  const ahora = new Date().toISOString();
  await sb.from("wa_contactos").update({
    nombre_perfil: perfil ?? c.nombre_perfil,
    ultimo_msg_cliente: ahora, ultimo_msg: ahora, ultimo_texto: texto.slice(0, 140),
    no_leidos: (c.no_leidos ?? 0) + 1,
  }).eq("id", c.id);

  try {
    const ref = texto.match(/\bHF-(\d{1,7})\b/i);
    if (ref) await vincularProspecto(c, Number(ref[1]), texto, perfil);
    else if (esNuevo) await notificar(`🆕 Nuevo contacto WhatsApp — ${perfil || "+" + telefono}`, texto, 4, c.id);
  } catch (e) { console.error("aviso prospecto", e); }

  // v16 (10-12): dos cerebros. Si el trigger cotizar_wa mandó este mensaje al cotizador ("master"), el bot normal no responde.
  const { data: alCotizador } = await sb.from("cotizador_wa_ruteados").select("mensaje_id").eq("mensaje_id", guardado.id).maybeSingle();
  if (alCotizador) return;

  if (c.modo === "humano") {
    await notificar(`💬 ${c.nombre || perfil || "+" + telefono} (atiende ${c.tomado_por ?? "equipo"})`, texto, 4, c.id);
    return;
  }

  await waMarcarLeido(msg.id);

  await new Promise((r) => setTimeout(r, ESPERA_MS));
  const { data: ultimo } = await sb.from("wa_mensajes").select("id").eq("contacto_id", c.id)
    .eq("direccion", "in").order("id", { ascending: false }).limit(1).single();
  if (ultimo && ultimo.id !== guardado.id) return;

  const { data: fresco } = await sb.from("wa_contactos").select("modo").eq("id", c.id).single();
  if (fresco?.modo === "humano") return;
  // v16: si mientras esperábamos empezó o sigue una cotización por "master", tampoco responde
  const { data: ses } = await sb.from("cotizador_wa_sesion").select("telefono").eq("telefono", telefono).gt("actualizado", new Date(Date.now() - 30 * 60000).toISOString()).maybeSingle();
  if (ses) return;

  const palabras = texto.trim().split(/\s+/).length;
  let respuesta: { texto: string; menu: boolean };
  // v14: cualquier mensaje corto que pida el menú u opciones ("tienes menú", "ver opciones", "menú?") muestra el menú con botones
  const pideMenu = /^\s*(men[uú]|opciones|inicio|0)\s*[.!?]?\s*$/i.test(texto) || (palabras <= 6 && /\b(men[uú]|opciones|productos|cat[aá]logo)\b/i.test(texto));
  const esSaludo = /^\W*(hola|al[oó]|buen[oa]s|buenos d[ií]as|buenas tardes|buenas noches|saludos|info|informaci[oó]n|consulta|quiero informaci[oó]n)/i.test(texto);
  const diceQueNecesita = /(planta|ptas|cloro|bacteria|bomba|soplador|agua|pozo|osmosis|seremi|regulariz|proyecto|mantenci|falla|problema|olor|precio|cotiz|visita)/i.test(texto);
  if (pideMenu && palabras <= 6) {
    respuesta = { texto: "Claro 👇 Toca *Nuestros productos* y elige lo que necesitas, o escríbeme tu consulta:", menu: true };
  } else if (pideMenu || (tipo === "text" && palabras <= 6 && !/\d/.test(texto) && !diceQueNecesita && (inicio || esSaludo))) {
    const nombre = (c.nombre || perfil || "").split(" ")[0];
    respuesta = { texto: `¡Hola${nombre ? " " + nombre : ""}! 👋 Soy el asistente de Hidrofresh. Elige una opción o cuéntame qué necesitas:`, menu: true };
  } else {
    try {
      respuesta = await responder(c.id);
    } catch (e) {
      console.error("agente", e);
      await notificar(`⚠️ Agente sin respuesta — ${c.nombre || perfil || "+" + telefono}`, `Error: ${e}\nÚltimo mensaje: ${texto}`, 5, c.id);
      respuesta = { texto: "Gracias por escribir a Hidrofresh. En un momento te respondemos. Mientras, puedes elegir una opción:", menu: true };
    }
  }

  let wamid: string;
  if (respuesta.menu) {
    try {
      wamid = await waEnviarMenu(telefono, respuesta.texto);
    } catch (e) {
      console.error("menú", e);
      wamid = (await waEnviarTexto(telefono, respuesta.texto.replace(/[:👇]+\s*$/u, ".")))[0];
    }
  } else {
    wamid = (await waEnviarTexto(telefono, respuesta.texto))[0];
  }
  const guardadoTexto = respuesta.menu ? `${respuesta.texto}\n[Se mostró el menú de opciones]` : respuesta.texto;
  await sb.from("wa_mensajes").insert({ contacto_id: c.id, wamid, direccion: "out", autor: "bot", tipo: respuesta.menu ? "menu" : "text", texto: guardadoTexto, estado: "sent" });
  await sb.from("wa_contactos").update({ ultimo_msg: new Date().toISOString(), ultimo_texto: respuesta.texto.slice(0, 140) }).eq("id", c.id);
}

const ROUTER_TOKEN = { v: "" };
async function interpretarMedio(mediaId: string, tipo: string, msg: any): Promise<string> {
  try {
    const f = await waDescargarMedia(mediaId);
    if (!f) return "(no se pudo descargar el archivo)";
    const okDoc = tipo !== "document" || /pdf|image\//.test(f.mime);
    if (!okDoc) return `(archivo ${f.mime || "sin tipo"}: por ahora solo se leen PDF e imágenes)`;
    if (!ROUTER_TOKEN.v) { const { data } = await sb.from("app_config").select("valor").eq("clave", "cron_token").maybeSingle(); ROUTER_TOKEN.v = String(data?.valor ?? ""); }
    const r = await fetch(`${env("SUPABASE_URL")}/functions/v1/ia-router`, {
      method: "POST", headers: { "Content-Type": "application/json", "x-cron-token": ROUTER_TOKEN.v },
      body: JSON.stringify({ medios: { mime: f.mime, base64: f.base64, funcion: "wa-webhook", limite_ms: 90_000 } }),
    });
    const j = await r.json().catch(() => null);
    if (!j?.ok) return tipo === "audio" ? "(no se pudo transcribir la nota de voz)" : "(no se pudo leer el archivo)";
    const etiqueta = tipo === "audio" ? "Transcripción" : tipo === "image" ? "Lo que se ve en la foto" : "Contenido del documento";
    return `${etiqueta}: ${String(j.texto).slice(0, 3000)}`;
  } catch (e) {
    console.error("medio", e);
    return "(no se pudo leer el archivo)";
  }
}
