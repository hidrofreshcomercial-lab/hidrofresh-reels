// cotizador-wa v3: logo desde el repo si no está en Storage.
// cotizador-wa v2: "master" abre un asistente paso a paso (saluda a Miguel o Cristian por su nombre). "cotizar ..." en una línea sigue funcionando.
// cotizador-wa v1: Miguel o Cristian escriben "cotizar ..." al WhatsApp del agente y reciben el PDF de la cotización.
// Lo llama el trigger cotizar_wa de wa_mensajes (pg_net) con x-cron-token. El trigger deja al bot en pausa
// (modo "humano") para ese mensaje; aquí se restaura el modo anterior al terminar.
// deno-lint-ignore-file no-explicit-any
import { createClient } from "npm:@supabase/supabase-js@2";
import { jsPDF } from "npm:jspdf@2.5.2";
import { hfBuildPDF, hfCalc, hfFmt, hfNumero } from "./cotpdf.js";
import { wizPaso } from "./wizard.js";

const SB_URL = Deno.env.get("SUPABASE_URL")!;
const sb = createClient(SB_URL, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const GRAPH = Deno.env.get("WA_GRAPH_VERSION") ?? "v23.0";
const PHONE_ID = Deno.env.get("WA_PHONE_NUMBER_ID") ?? "";
const WA_TOKEN = Deno.env.get("WA_ACCESS_TOKEN") ?? "";
const FOTOS = ["P06b_planta_terminada", "P10_plantas_instaladas", "P09_instalacion_terminada"];
const AYUDA = "Para cotizar escribe, separado por comas:\n\n*cotizar* cliente, lugar, modelo, valor planta, flete X, asesoría X\n\nEjemplo:\ncotizar Juan Pérez, Pucón, HF 2,6, 3.100.000, flete 350.000, asesoría 185.000\n\nOpcional: \"2 módulos\", \"12 personas\", \"plazo 25\", \"correo x@y.cl\", y adicionales con su precio, por ejemplo \"estación elevadora 1.500.000\" o \"tecle opcional 450.000\".";

const num = (s: string) => +String(s).replace(/[^\d]/g, "") || 0;
const normModelo = (s: string) => s.toUpperCase().replace(/NGD/g, "").replace(/\s+/g, "").replace(/\./g, ",");

async function waTexto(to: string, body: string) {
  const r = await fetch(`https://graph.facebook.com/${GRAPH}/${PHONE_ID}/messages`, { method: "POST", headers: { Authorization: `Bearer ${WA_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", to, type: "text", text: { preview_url: false, body } }) });
  const j = await r.json(); if (!r.ok) throw new Error(`WhatsApp ${r.status}: ${JSON.stringify(j)}`); return j.messages?.[0]?.id as string;
}
async function waDocumento(to: string, pdf: Uint8Array, nombre: string, caption: string) {
  const fd = new FormData();
  fd.append("messaging_product", "whatsapp"); fd.append("type", "application/pdf");
  fd.append("file", new Blob([pdf], { type: "application/pdf" }), nombre);
  const up = await fetch(`https://graph.facebook.com/${GRAPH}/${PHONE_ID}/media`, { method: "POST", headers: { Authorization: `Bearer ${WA_TOKEN}` }, body: fd });
  const uj = await up.json(); if (!up.ok || !uj.id) throw new Error(`Subir PDF ${up.status}: ${JSON.stringify(uj)}`);
  const r = await fetch(`https://graph.facebook.com/${GRAPH}/${PHONE_ID}/messages`, { method: "POST", headers: { Authorization: `Bearer ${WA_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", to, type: "document", document: { id: uj.id, filename: nombre, caption } }) });
  const j = await r.json(); if (!r.ok) throw new Error(`Enviar PDF ${r.status}: ${JSON.stringify(j)}`); return j.messages?.[0]?.id as string;
}
async function aDataUrl(r: Response) {
    const b = new Uint8Array(await r.arrayBuffer()); let s = ""; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
    return "data:image/jpeg;base64," + btoa(s);
}
async function logo() {
  try { const { data } = await sb.storage.from("documentos").download("cotizador/logo.jpg"); if (data) return await aDataUrl(new Response(data)); } catch { /* respaldo abajo */ }
  // v3: respaldo en el repo público (fuentes/logo_cotizador.jpg)
  try { const r = await fetch("https://raw.githubusercontent.com/hidrofreshcomercial-lab/hidrofresh-reels/main/fuentes/logo_cotizador.jpg"); return r.ok ? await aDataUrl(r) : null; } catch { return null; }
}
async function foto(nombre: string) {
  try {
    const r = await fetch(`${SB_URL}/storage/v1/object/public/redes/${nombre}.jpg`); if (!r.ok) return null;
    const b = new Uint8Array(await r.arrayBuffer()); let s = ""; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
    return "data:image/jpeg;base64," + btoa(s);
  } catch { return null; }
}

function parsear(texto: string, modelos: any[], catalogo: any[]) {
  let t = texto.replace(/^\s*\/?cotiz[a-záéíóú]*\s*:?\s*/i, "");
  const mm = t.match(/\bHF\s*\d+(?:[.,]\d+)?(?:\s*NGD)?\b/i);
  const modeloTxt = mm ? mm[0] : ""; if (mm) t = t.replace(mm[0], " ");
  const modelo = modeloTxt ? modelos.find((m) => normModelo(m.modelo) === normModelo(modeloTxt)) : null;
  let mod = 1; const md = t.match(/(\d)\s*m[oó]dulos?\b|\bm[oó]dulos?\s*:?\s*(\d)|\bx\s*(\d)\b/i); if (md) { mod = +(md[1] || md[2] || md[3]) || 1; t = t.replace(md[0], " "); }
  const q: any = { modulos: Math.min(4, Math.max(1, mod)), adicionales: [] as any[], ciudad_emision: "Santiago", plazo: 10 };
  const textos: string[] = [];
  for (const raw of t.split(/[,;\n|]+/).map((s) => s.trim()).filter(Boolean)) {
    const p = raw.replace(/\s+/g, " ");
    const correo = p.match(/[\w.+-]+@[\w-]+\.[\w.]+/); if (correo) { q.correo = correo[0]; continue; }
    if (/^flete\b/i.test(p)) { q.flete = num(p); continue; }
    if (/^(ases|asesor)/i.test(p)) { q.asesoria = num(p); continue; }
    if (/personas?\b/i.test(p) && /\d/.test(p)) { q.personas = num(p); continue; }
    if (/^plazo\b|d[ií]as/i.test(p) && /\d/.test(p)) { q.plazo = num(p) || 10; continue; }
    if (/^(rut)\b/i.test(p)) { q.rut = p.replace(/^rut\s*:?\s*/i, ""); continue; }
    if (/^(tel|fono|whats)/i.test(p)) { q.telefono = p.replace(/^[a-záéíóú]+\s*:?\s*/i, ""); continue; }
    if (/^(valor|precio|planta)\b/i.test(p) && /\d/.test(p)) { q.valor_planta = num(p); continue; }
    if (/^[$\s\d.]+$/.test(p)) { if (!q.valor_planta) q.valor_planta = num(p); continue; }
    if (/\d{4,}|\d{1,3}(\.\d{3})+/.test(p) && /[a-záéíóúñ]{3,}/i.test(p)) {
      const opcional = /\bopcional\b/i.test(p);
      const nombre = p.replace(/\bopcional\b/i, "").replace(/\$?\s*\d[\d.]*\s*$/, "").replace(/\s{2,}/g, " ").trim();
      const cat = catalogo.find((c) => c.nombre.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "") === nombre.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, ""));
      q.adicionales.push({ nombre: cat?.nombre ?? nombre.charAt(0).toUpperCase() + nombre.slice(1), descripcion: cat?.descripcion ?? "", cant: 1, precio: num(p.match(/\d[\d.]*\s*$/)?.[0] ?? ""), opcional });
      continue;
    }
    textos.push(p);
  }
  q.cliente = textos[0] ?? ""; q.lugar = textos[1] ?? "";
  if (modelo) { q.modelo = modelo.modelo; q.capacidad_lpd = +modelo.capacidad_lpd; q.personas_modelo = modelo.personas; }
  else if (modeloTxt) q.modelo_no_encontrado = modeloTxt;
  const falta: string[] = [];
  if (!q.cliente) falta.push("nombre del cliente");
  if (!q.lugar) falta.push("lugar");
  if (!modelo) falta.push(modeloTxt ? `el modelo "${modeloTxt}" (no está en la lista)` : "modelo (ej: HF 2,6)");
  if (!q.valor_planta) falta.push("valor de la planta");
  return { q, falta };
}

async function generar(q: any, telefono: string, dry: boolean, registrar: (t: string, w?: string) => Promise<void>, out: any) {
  q.foto = FOTOS[0]; q.ciudad_emision = q.ciudad_emision || "Santiago"; q.plazo = q.plazo || 10; q.modulos = q.modulos || 1; q.adicionales = q.adicionales || [];
  if (dry) { q.numero = 99999; q.fecha = new Date().toISOString(); }
  else {
    const { data: row, error } = await sb.rpc("cotizador_guardar_srv", { d: q });
    if (error) throw new Error("Guardar: " + error.message);
    const r = Array.isArray(row) ? row[0] : row; q.numero = r.numero; q.fecha = r.creado_en; out.id = r.id;
  }
  const [lg, f0, f1, f2] = await Promise.all([logo(), ...FOTOS.map(foto)]);
  const doc = hfBuildPDF(jsPDF, q, { logo: lg, foto: f0, fotos2: [f1, f2] });
  const pdf = new Uint8Array(doc.output("arraybuffer"));
  const C = hfCalc(q), n = hfNumero(q.numero, q.fecha);
  const nombre = ("Cotizacion_" + n + "_" + q.modelo + "_" + q.cliente).normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^\w-]+/g, "_").replace(/_+$/, "") + ".pdf";
  const caption = `Cotización N° ${n} · ${q.cliente} · ${q.lugar}\n${C.mod > 1 ? C.mod + " × " : ""}${q.modelo} · Total ${hfFmt(C.total)} IVA incluido.\nQuedó guardada en el cotizador (también puedes sacarla en Word desde el panel). Reenvíala al cliente.\n\nEscribe *master* para hacer otra.`;
  out.pdf_bytes = pdf.length; out.numero = n; out.total = C.total; out.logo = !!lg;
  if (!dry) await registrar(`[Documento: ${nombre}] ${caption}`, await waDocumento(telefono, pdf, nombre, caption));
}

Deno.serve(async (req) => {
  const body = await req.json().catch(() => ({}));
  const { data: cfg } = await sb.from("app_config").select("clave,valor").in("clave", ["cron_token", "cotizador_wa_telefonos", "cotizador_wa_equipo"]);
  const conf = Object.fromEntries((cfg ?? []).map((x: any) => [x.clave, String(x.valor ?? "")]));
  if (!conf.cron_token || req.headers.get("x-cron-token") !== conf.cron_token) return new Response("no autorizado", { status: 401 });
  const telefono = String(body.telefono ?? ""), texto = String(body.texto ?? ""), dry = !!body.dry;
  if (!telefono || !(conf.cotizador_wa_telefonos ?? "").split(",").map((s) => s.trim()).includes(telefono)) return new Response("número no permitido", { status: 403 });
  const quien = Object.fromEntries((conf.cotizador_wa_equipo ?? "").split(",").map((p) => p.split(":").map((x) => x.trim())))[telefono] ?? "";
  const out: any = { respuestas: [] };
  const registrar = async (t: string, wamid?: string) => {
    out.respuestas.push(t);
    if (body.contacto_id && !dry) await sb.from("wa_mensajes").insert({ contacto_id: body.contacto_id, wamid, direccion: "out", autor: "bot", tipo: "text", texto: t, estado: "sent" });
  };
  const responder = async (t: string) => { await registrar(t, dry ? undefined : await waTexto(telefono, t)); };
  try {
    const [{ data: modelos }, { data: catalogo }, { data: sesRow }] = await Promise.all([
      sb.from("cotizador_modelos").select("*").eq("activo", true).order("capacidad_lpd"),
      sb.from("cotizador_adicionales").select("*").eq("activo", true).order("orden"),
      sb.from("cotizador_wa_sesion").select("*").eq("telefono", telefono).gt("actualizado", new Date(Date.now() - 30 * 60000).toISOString()).maybeSingle(),
    ]);
    // Atajo en una línea: "cotizar cliente, lugar, HF 2,6, valor, flete X, asesoría X"
    if (!sesRow && /^\s*\/?cotiz/i.test(texto)) {
      const { q, falta } = parsear(texto, modelos ?? [], catalogo ?? []);
      out.parse = q;
      if (falta.length) { await responder(`No pude armar la cotización. Falta: ${falta.join(", ")}.\n\n${AYUDA}\n\nO escribe *master* y te pido los datos de a uno.`); return Response.json(out); }
      await generar(q, telefono, dry, registrar, out);
      return Response.json(out);
    }
    // Asistente paso a paso ("master")
    const r = wizPaso(sesRow ? { paso: sesRow.paso, datos: sesRow.datos } : null, texto, { nombre: quien, modelos: modelos ?? [], catalogo: catalogo ?? [] });
    if (!dry) {
      if (r.ses) await sb.from("cotizador_wa_sesion").upsert({ telefono, paso: r.ses.paso, datos: r.ses.datos, actualizado: new Date().toISOString() });
      else await sb.from("cotizador_wa_sesion").delete().eq("telefono", telefono);
    }
    out.paso = r.ses?.paso ?? null;
    if (r.resp) await responder(r.resp);
    if (r.generar) { if (!dry) await waTexto(telefono, "Armando la cotización… ⏳"); await generar(r.generar, telefono, dry, registrar, out); }
    return Response.json(out);
  } catch (e) {
    out.error = String((e as Error)?.message ?? e);
    console.error("cotizador-wa", out.error);
    if (!dry) { try { await registrar("No pude generar la cotización: " + out.error.slice(0, 300), await waTexto(telefono, "No pude generar la cotización por un error interno. Inténtalo de nuevo o usa el cotizador del panel.")); } catch (_) { /* nada */ } }
    return Response.json(out, { status: 500 });
  } finally {
    if (body.contacto_id && !dry) {
      // El bot vuelve a su modo anterior 6 s después del último mensaje de esta persona (así no contesta encima del asistente).
      for (let i = 0; i < 6; i++) {
        const { data: ult } = await sb.from("wa_mensajes").select("creado").eq("contacto_id", body.contacto_id).eq("direccion", "in").order("id", { ascending: false }).limit(1).maybeSingle();
        const espera = 6000 - (Date.now() - new Date(ult?.creado ?? Date.now()).getTime());
        if (espera <= 0) break;
        await new Promise((res) => setTimeout(res, espera));
      }
      // Solo pasa por aquí el equipo (Miguel/Cristian): su contacto queda siempre con el bot activo.
      await sb.from("wa_contactos").update({ modo: "bot" }).eq("id", body.contacto_id);
    }
  }
});
