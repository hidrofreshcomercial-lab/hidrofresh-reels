import { createClient } from "npm:@supabase/supabase-js@2";

export const env = (k: string, def = "") => Deno.env.get(k) ?? def;

export const sb = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });

export const TZ = "America/Santiago";
const GRAPH = env("WA_GRAPH_VERSION", "v23.0");
const PHONE_ID = env("WA_PHONE_NUMBER_ID");
const WA_TOKEN = env("WA_ACCESS_TOKEN");

export async function waEnviarTexto(to: string, texto: string): Promise<string[]> {
  const partes: string[] = [];
  let resto = texto.trim();
  while (resto.length > 3800) {
    let corte = resto.lastIndexOf("\n", 3800);
    if (corte < 1000) corte = 3800;
    partes.push(resto.slice(0, corte));
    resto = resto.slice(corte).trim();
  }
  if (resto) partes.push(resto);
  const ids: string[] = [];
  for (const body of partes) {
    const r = await fetch(`https://graph.facebook.com/${GRAPH}/${PHONE_ID}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${WA_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", to, type: "text", text: { preview_url: false, body } }),
    });
    const j = await r.json();
    if (!r.ok) throw new Error(`WhatsApp ${r.status}: ${JSON.stringify(j)}`);
    ids.push(j.messages?.[0]?.id);
  }
  return ids;
}

export const MENU = [
  { id: "ptas", title: "Planta aguas servidas", description: "Diseño, fabricación e instalación de PTAS" },
  { id: "agua_potable", title: "Agua potable", description: "Potabilización, osmosis inversa y tratamiento de pozos" },
  { id: "cloro", title: "Cloro en tabletas", description: "Baldes de 5 kg y 20 kg para desinfección" },
  { id: "bacterias", title: "Bacterias para planta", description: "Bacterias biológicas para PTAS y fosas" },
  { id: "bombas", title: "Bombas y sopladores", description: "Bombas de agua, elevadoras y blowers" },
  { id: "mejora", title: "Mejora de planta", description: "Upgrade o ampliación de una planta existente" },
  { id: "regularizacion", title: "Seremi y proyectos", description: "Regularización sanitaria, planimetría y proyecto" },
  { id: "soporte", title: "Mantención y soporte", description: "Problemas, fallas o mantención de tu planta" },
  { id: "persona", title: "Hablar con una persona", description: "Te contacta Ventas o Soporte" },
];

export async function waEnviarMenu(to: string, cuerpo: string): Promise<string> {
  const r = await fetch(`https://graph.facebook.com/${GRAPH}/${PHONE_ID}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${WA_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      messaging_product: "whatsapp", recipient_type: "individual", to, type: "interactive",
      interactive: {
        type: "list",
        body: { text: cuerpo.slice(0, 1000) },
        footer: { text: "También puedes escribir tu consulta" },
        action: { button: "Nuestros productos", sections: [{ title: "Catálogo Hidrofresh", rows: MENU }] },
      },
    }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(`WhatsApp menú ${r.status}: ${JSON.stringify(j)}`);
  return j.messages?.[0]?.id;
}

export async function waMarcarLeido(wamid: string) {
  try {
    await fetch(`https://graph.facebook.com/${GRAPH}/${PHONE_ID}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${WA_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify({ messaging_product: "whatsapp", status: "read", message_id: wamid, typing_indicator: { type: "text" } }),
    });
  } catch (_) { /* no es crítico */ }
}

export async function notificar(titulo: string, mensaje: string, prioridad: 3 | 4 | 5 = 4, contactoId?: string) {
  const topic = env("NTFY_TOPIC");
  if (!topic) { console.error("ntfy: NTFY_TOPIC vacío"); return; }
  const { data } = await sb.from("wa_config").select("valor").eq("clave", "url_bandeja").maybeSingle();
  const base = data?.valor || "";
  const payload: Record<string, unknown> = { topic, title: titulo, message: mensaje.slice(0, 1500), priority: prioridad, tags: ["droplet"] };
  const acciones: Record<string, unknown>[] = [];
  if (contactoId) {
    const { data: c } = await sb.from("wa_contactos").select("telefono, nombre, nombre_perfil, tema").eq("id", contactoId).maybeSingle();
    if (c?.telefono) {
      const saludo = `Hola ${c.nombre || c.nombre_perfil || ""}, te escribo de Hidrofresh por tu consulta${c.tema ? " sobre " + c.tema.replace(/^[a-z_]+: /, "") : ""}.`;
      acciones.push({ action: "view", label: "💬 WhatsApp", url: `https://wa.me/${c.telefono}?text=${encodeURIComponent(saludo)}`, clear: true });
      acciones.push({ action: "view", label: "📞 Llamar", url: `tel:+${c.telefono}` });
      payload.click = `https://wa.me/${c.telefono}`;
    }
  }
  if (base) acciones.push({ action: "view", label: "📥 Bandeja", url: `${base}${contactoId ? `#${contactoId}` : ""}` });
  if (acciones.length) payload.actions = acciones;
  const { error } = await sb.rpc("wa_notificar", { p: payload });
  if (error) console.error("ntfy", error.message);
}

export function offsetSantiago(d: Date): number {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: TZ, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
      .formatToParts(d).map((x) => [x.type, x.value]),
  );
  const comoUTC = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return Math.round((comoUTC - d.getTime()) / 60000);
}

export function santiagoAUtc(y: number, mes: number, dia: number, h: number, min: number): Date {
  const aprox = new Date(Date.UTC(y, mes - 1, dia, h, min));
  return new Date(aprox.getTime() - offsetSantiago(aprox) * 60000);
}

export function partesSantiago(d: Date) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: TZ, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", weekday: "short" })
      .formatToParts(d).map((x) => [x.type, x.value]),
  );
  const dows: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
  return { y: +p.year, mes: +p.month, dia: +p.day, h: +p.hour, min: +p.minute, dow: dows[p.weekday] };
}

export function fmtSantiago(d: Date): string {
  return new Intl.DateTimeFormat("es-CL", { timeZone: TZ, weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }).format(d);
}

export const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

// v16: baja un archivo que mandó el cliente (nota de voz, foto, documento) desde la API oficial de WhatsApp
export async function waDescargarMedia(mediaId: string): Promise<{ mime: string; base64: string; bytes: number } | null> {
  const meta = await fetch(`https://graph.facebook.com/${GRAPH}/${mediaId}`, { headers: { Authorization: `Bearer ${WA_TOKEN}` } });
  if (!meta.ok) return null;
  const j = await meta.json();
  if (!j.url || (j.file_size && j.file_size > 18 * 1024 * 1024)) return null;
  const r = await fetch(j.url, { headers: { Authorization: `Bearer ${WA_TOKEN}` } });
  if (!r.ok) return null;
  const b = new Uint8Array(await r.arrayBuffer());
  let s = ""; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return { mime: String(j.mime_type ?? r.headers.get("content-type") ?? "").split(";")[0], base64: btoa(s), bytes: b.length };
}
