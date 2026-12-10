// deno-lint-ignore-file no-explicit-any
import { createClient } from "npm:@supabase/supabase-js@2";
// prospeccion-agente v8.8 (Maps: corre la zona que Apify ya dejó lista; agentes ruta5-mapa y mineria-mediana con Maps — Miguel 10-12) v8.7 (descartes_ia: la IA cuenta por qué descartó cada resultado; segunda_opinion: si la IA no propone nada con 25+ resultados, segunda pasada sin lista de exclusión y criterio amplio — la validación dura y el control de duplicados siguen igual; pregunta del coordinador 08-12, ingeniero 09-12) v8.6 (por_consulta en prospeccion_ejecuciones: resultados, propuestos y nuevos de cada consulta y de Google Maps; pedido del coordinador 07-12, ingeniero 08-12) v8.5 (IA vía ia-router: solo modelos gratis, USD 0) v8.3 (máx. 4 corridas de Apify a la vez) v8.2 (Google Maps vía Apify en segundo plano) v8 (ficha Preparar llamada) v7.x (dos ramas, filtros de competidores y medios, web propia) v5: búsqueda en cascada de buscadores (tabla buscadores).
// Llamadas: {diagnostico:true} | {agente:"slug", zona?:n} | {cron:true} | {recalcular:true}

function svc() {
  const raw = Deno.env.get("SUPABASE_SECRET_KEYS");
  const k = raw ? JSON.parse(raw)["default"] : Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  return createClient(Deno.env.get("SUPABASE_URL")!, k!);
}
async function autorizado(req: Request, sb: any): Promise<string | false> {
  const cron = req.headers.get("x-cron-token");
  if (cron) { const { data } = await sb.from("app_config").select("valor").eq("clave", "cron_token").maybeSingle(); return !!data?.valor && cron === String(data.valor) ? "cron" : false; }
  const t = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!t) return false;
  const { data, error } = await sb.auth.getUser(t);
  const email = data?.user?.email?.toLowerCase();
  if (error || !email) return false;
  const { data: u } = await sb.from("app_usuarios").select("activo").eq("email", email).maybeSingle();
  return u?.activo ? email : false;
}
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-cron-token", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...CORS, "content-type": "application/json" } });

const GEMINI = (Deno.env.get("GEMINI_API_KEY") ?? "").trim();
const T0 = { v: 0 }; const resta = () => 140_000 - (Date.now() - T0.v);

async function fetchT(url: string, init: RequestInit = {}, ms = 20_000) {
  const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), Math.max(1000, Math.min(ms, resta() - 2000)));
  try { return await fetch(url, { ...init, signal: ctl.signal }); } finally { clearTimeout(tm); }
}

// ---------- Buscadores en cascada ----------
type R = { titulo: string; link: string; texto: string; telefono?: string; direccion?: string };
const CFG: Record<string, string> = {};
async function cargarClaves(sb: any) {
  const { data } = await sb.from("app_config").select("clave,valor").like("clave", "%_api_key");
  for (const x of data ?? []) CFG[x.clave] = String(x.valor ?? "").trim();
}
const clave = (p: string) => (Deno.env.get(p.toUpperCase() + "_API_KEY") ?? CFG[p + "_api_key"] ?? "").trim();
class Agotado extends Error { horas: number; constructor(m: string, horas: number) { super(m); this.horas = horas; } }
async function pedir(url: string, init: RequestInit, prov: string) {
  const r = await fetchT(url, init, 25_000);
  const tx = await r.text();
  if (r.ok) return tx;
  const msg = `${prov} ${r.status}: ${tx.replace(/\s+/g, " ").slice(0, 200)}`;
  if (r.status === 429) throw new Agotado(msg, 1);
  if ([401, 402, 403, 432, 433].includes(r.status) || /credits?|quota|exceeded|insufficient|usage limit/i.test(tx)) throw new Agotado(msg, 24 * 31);
  throw new Error(msg);
}
// "site:dominio" en la consulta: Serper lo entiende; a los demás se les pasa como filtro de dominio
const sitio = (q: string) => { const m = q.match(/\bsite:([^\s]+)/i); return { q: q.replace(/\bsite:[^\s]+/i, "").replace(/\s+/g, " ").trim(), d: m ? m[1] : "" }; };
const LARGO = 900;
const PROV: Record<string, (q: string, k: string) => Promise<R[]>> = {
  async tavily(q0, k) {
    const { q, d } = sitio(q0);
    const j = JSON.parse(await pedir("https://api.tavily.com/search", { method: "POST", headers: { Authorization: "Bearer " + k, "content-type": "application/json" }, body: JSON.stringify({ query: q, max_results: 15, country: "chile", search_depth: "basic", ...(d ? { include_domains: [d] } : {}) }) }, "tavily"));
    return (j.results ?? []).map((x: any) => ({ titulo: x.title ?? "", link: x.url ?? "", texto: String(x.content ?? "").slice(0, LARGO) }));
  },
  async firecrawl(q, k) {
    const j = JSON.parse(await pedir("https://api.firecrawl.dev/v2/search", { method: "POST", headers: { Authorization: "Bearer " + k, "content-type": "application/json" }, body: JSON.stringify({ query: q, limit: 10, location: "Chile" }) }, "firecrawl"));
    const L = Array.isArray(j.data) ? j.data : (j.data?.web ?? []);
    return L.map((x: any) => ({ titulo: x.title ?? "", link: x.url ?? "", texto: String(x.description ?? x.snippet ?? "").slice(0, 500) }));
  },
  async linkup(q0, k) {
    const { q, d } = sitio(q0);
    const j = JSON.parse(await pedir("https://api.linkup.so/v1/search", { method: "POST", headers: { Authorization: "Bearer " + k, "content-type": "application/json" }, body: JSON.stringify({ q, depth: "standard", outputType: "searchResults", ...(d ? { includeDomains: [d] } : {}) }) }, "linkup"));
    return (j.results ?? []).map((x: any) => ({ titulo: x.name ?? x.title ?? "", link: x.url ?? "", texto: String(x.content ?? "").slice(0, LARGO) }));
  },
  async exa(q0, k) {
    const { q, d } = sitio(q0);
    const j = JSON.parse(await pedir("https://api.exa.ai/search", { method: "POST", headers: { "x-api-key": k, "content-type": "application/json" }, body: JSON.stringify({ query: q, numResults: 10, userLocation: "CL", ...(d ? { includeDomains: [d] } : {}), contents: { text: { maxCharacters: LARGO } } }) }, "exa"));
    return (j.results ?? []).map((x: any) => ({ titulo: x.title ?? "", link: x.url ?? "", texto: String(x.text ?? x.summary ?? "").slice(0, LARGO) }));
  },
  async brave(q, k) {
    const j = JSON.parse(await pedir("https://api.search.brave.com/res/v1/web/search?count=20&country=CL&search_lang=es&q=" + encodeURIComponent(q), { headers: { "X-Subscription-Token": k, Accept: "application/json" } }, "brave"));
    return (j.web?.results ?? []).map((x: any) => ({ titulo: x.title ?? "", link: x.url ?? "", texto: String(x.description ?? "").replace(/<[^>]+>/g, "").slice(0, 500) }));
  },
  async duckduckgo(q) {
    const html = await pedir("https://html.duckduckgo.com/html/?kl=cl-es&q=" + encodeURIComponent(q), { headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124 Safari/537.36", "Accept-Language": "es-CL,es" } }, "duckduckgo");
    if (/anomaly|captcha|challenge/i.test(html) && !/result__a/.test(html)) throw new Agotado("duckduckgo bloqueó la consulta", 6);
    const out: R[] = []; const re = /<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?(?:<a[^>]+class="result__snippet"[^>]*>([\s\S]*?)<\/a>)?/g;
    let m; const limpia = (t: string) => t.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ").trim();
    while ((m = re.exec(html)) && out.length < 20) {
      let u = m[1]; const g = u.match(/uddg=([^&]+)/); if (g) u = decodeURIComponent(g[1]); if (u.startsWith("//")) u = "https:" + u;
      if (/duckduckgo\.com\/y\.js|ad_provider/.test(u)) continue;
      out.push({ titulo: limpia(m[2]), link: u, texto: limpia(m[3] ?? "") });
    }
    return out;
  },
  async serper(q, k) {
    const j = JSON.parse(await pedir("https://google.serper.dev/search", { method: "POST", headers: { "X-API-KEY": k, "Content-Type": "application/json" }, body: JSON.stringify({ q, gl: "cl", hl: "es", num: 20 }) }, "serper"));
    return (j.organic ?? []).map((o: any) => ({ titulo: o.title, link: o.link, texto: o.snippet ?? "" }));
  },
};
const mesActual = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 7);
async function anotar(sb: any, b: any, ok: boolean, n = 1, err?: string, horas?: number) {
  const mes = mesActual(); const u: any = { mes, usadas_mes: (b.mes === mes ? b.usadas_mes : 0) + n, usadas_total: (b.usadas_total ?? 0) + n };
  if (ok) u.ultimo_ok = new Date().toISOString();
  if (err) { u.ultimo_error = err.slice(0, 300); u.ultimo_error_en = new Date().toISOString(); }
  if (horas) u.agotado_hasta = new Date(Date.now() + horas * 3600e3).toISOString();
  Object.assign(b, u); await sb.from("buscadores").update(u).eq("proveedor", b.proveedor);
}
const BUSC: { lista: any[] } = { lista: [] };
async function buscadores(sb: any) {
  if (!BUSC.lista.length) { const { data } = await sb.from("buscadores").select("*").order("orden"); BUSC.lista = data ?? []; }
  const mes = mesActual();
  return BUSC.lista.filter((b) => b.activo && PROV[b.proveedor] && (b.tipo === "sin_clave" || clave(b.proveedor))
    && !(b.agotado_hasta && new Date(b.agotado_hasta) > new Date())
    && !(b.cupo && b.tipo === "mensual" && b.mes === mes && b.usadas_mes >= b.cupo));
}
async function buscar(sb: any, q: string, usados: Set<string>): Promise<R[]> {
  for (const b of await buscadores(sb)) {
    try {
      const r = (await PROV[b.proveedor](q, clave(b.proveedor))).filter((x) => x.link || x.titulo);
      await anotar(sb, b, r.length > 0, 1, r.length ? undefined : "sin resultados para: " + q.slice(0, 80));
      if (r.length) { usados.add(b.nombre); return r; }
    } catch (e) {
      const ag = e instanceof Agotado;
      await anotar(sb, b, false, ag ? 0 : 1, e instanceof Error ? e.message : String(e), ag ? (e as Agotado).horas : undefined);
    }
  }
  throw new Error("Ningún buscador disponible (todos agotados o sin clave). Revisa la tabla de buscadores en la página Agentes.");
}
// Google Maps (teléfonos). v8.2: Apify corre en segundo plano (tarda 1-3 min): cada vuelta deja pedida la PRÓXIMA zona
// y el cron recoge los lugares en mapas_cache; la vuelta siguiente los usa. Si no hay caché, Serper (Maps) en el momento.
const MAPS_AG = ["ruta5-mapa", "mineria-mediana", "ruta5", "chicureo", "hoteles", "salmoneras", "mineria", "constructoras", "apr", "agro"];
const APIFY_ACT = "compass~google-maps-extractor", MAPS_POR_ZONA = 25;
const qMaps = (ag: any, zona: string) => String(ag.consultas?.[0] ?? "").replaceAll("{zona}", zona).replace(/\b(contacto|correo|email|teléfono|Chile)\b/gi, "").replace(/\s+/g, " ").trim();
const lugarR = (p: any): R => { const tel = p.phone ?? p.phoneUnformatted ?? ""; return { titulo: p.title ?? "", link: p.website ?? "", texto: [p.address, p.categoryName, tel ? "Tel: " + tel : "", p.totalScore ? `${p.totalScore}★ (${p.reviewsCount ?? 0} reseñas)` : ""].filter(Boolean).join(" · "), telefono: tel, direccion: p.address ?? "" }; };
async function apifyFila(sb: any) {
  await buscadores(sb);
  const ap = BUSC.lista.find((x) => x.proveedor === "apify"), mes = mesActual();
  if (!ap || !ap.activo || !clave("apify") || (ap.agotado_hasta && new Date(ap.agotado_hasta) > new Date())) return null;
  if (ap.cupo && ap.mes === mes && ap.usadas_mes + MAPS_POR_ZONA > ap.cupo) return null;
  return ap;
}
async function apifyPedir(sb: any, ag: any, zona: string) {
  if (!MAPS_AG.includes(ag.slug) || !zona) return;
  const ap = await apifyFila(sb); if (!ap) return;
  const { data: ya } = await sb.from("mapas_cache").select("id").eq("agente", ag.slug).eq("zona", zona).in("estado", ["corriendo", "listo", "usado"]).gte("creado", new Date(Date.now() - 30 * 864e5).toISOString()).limit(1);
  if (ya?.length) return;
  const { count } = await sb.from("mapas_cache").select("id", { count: "exact", head: true }).eq("estado", "corriendo");
  if ((count ?? 0) >= 4) return; // el plan gratis permite 5 corridas a la vez
  const q = qMaps(ag, zona);
  try {
    const r = await fetchT(`https://api.apify.com/v2/acts/${APIFY_ACT}/runs?token=${encodeURIComponent(clave("apify"))}`, { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ searchStringsArray: [q], locationQuery: "Chile", maxCrawledPlacesPerSearch: MAPS_POR_ZONA, language: "es", skipClosedPlaces: true }) }, 15_000);
    const tx = await r.text();
    if (!r.ok) { const msg = `apify ${r.status}: ${tx.replace(/\s+/g, " ").slice(0, 200)}`; await anotar(sb, ap, false, 0, msg, /concurrent/i.test(tx) ? undefined : [401, 402, 403].includes(r.status) || /credit|usage limit|quota|insufficient/i.test(tx) ? 24 * 31 : 1); return; }
    const id = JSON.parse(tx)?.data?.id;
    if (id) await sb.from("mapas_cache").insert({ agente: ag.slug, zona, q, run_id: id });
  } catch (e) { await anotar(sb, ap, false, 0, "apify: " + String((e as Error)?.message ?? e).slice(0, 150)); }
}
async function apifyRecoger(sb: any) {
  const { data: L } = await sb.from("mapas_cache").select("id,run_id,creado").eq("estado", "corriendo").order("id").limit(8);
  if (!L?.length || !clave("apify")) return 0;
  await buscadores(sb); const ap = BUSC.lista.find((x) => x.proveedor === "apify");
  let n = 0;
  for (const x of L) {
    try {
      const r = await fetchT(`https://api.apify.com/v2/actor-runs/${x.run_id}?token=${encodeURIComponent(clave("apify"))}`, {}, 10_000);
      const run = (await r.json())?.data ?? {};
      if (run.status === "SUCCEEDED") {
        const d = await fetchT(`https://api.apify.com/v2/datasets/${run.defaultDatasetId}/items?clean=true&format=json&token=${encodeURIComponent(clave("apify"))}`, {}, 15_000);
        const items = ((await d.json()) ?? []).filter((p: any) => p && p.title).map(lugarR);
        await sb.from("mapas_cache").update({ estado: "listo", items, lugares: items.length, listo_en: new Date().toISOString() }).eq("id", x.id);
        if (ap) await anotar(sb, ap, items.length > 0, Math.max(1, items.length), items.length ? undefined : "sin lugares");
        n++;
      } else if (["FAILED", "ABORTED", "TIMED-OUT"].includes(run.status) || Date.now() - new Date(x.creado).getTime() > 3 * 3600e3) {
        await sb.from("mapas_cache").update({ estado: "fallo", error: String(run.status ?? "sin estado") }).eq("id", x.id);
      }
    } catch (_) { /* reintenta en el próximo cron */ }
  }
  return n;
}
// Serper (Maps) en el momento: respaldo cuando aún no hay caché de Apify para esa zona
async function mapas(sb: any, q: string): Promise<R[]> {
  const b = (await buscadores(sb)).find((x) => x.proveedor === "serper"); if (!b) return [];
  try {
    const j = JSON.parse(await pedir("https://google.serper.dev/places", { method: "POST", headers: { "X-API-KEY": clave("serper"), "Content-Type": "application/json" }, body: JSON.stringify({ q, gl: "cl", hl: "es" }) }, "serper"));
    await anotar(sb, b, true);
    return (j.places ?? []).map((p: any) => ({ titulo: p.title, link: p.website ?? "", texto: [p.address, p.category, p.phoneNumber ? "Tel: " + p.phoneNumber : ""].filter(Boolean).join(" · "), telefono: p.phoneNumber ?? "", direccion: p.address ?? "" }));
  } catch (e) { const ag = e instanceof Agotado; await anotar(sb, b, false, ag ? 0 : 1, String(e), ag ? (e as Agotado).horas : undefined); return []; }
}

// ---------- IA: respaldo directo a la capa gratuita de Gemini (solo si ia-router no responde) ----------
const MODELOS = [Deno.env.get("GEMINI_MODEL"), "gemini-flash-lite-latest", "gemini-3.5-flash-lite", "gemini-flash-latest", "gemini-3.8-flash"].filter(Boolean) as string[];
const MOD = { ok: "" }; const MUERTO = new Set<string>(); const IA = { usada: "" }; // IA.usada: proveedor:modelo que respondió
async function geminiSolo(prompt: string, ult: string[]): Promise<string | null> {
  if (!GEMINI) return null;
  const orden = [...new Set([MOD.ok, ...MODELOS].filter(Boolean))].filter((m) => !MUERTO.has(m));
  for (const m of orden) for (let intento = 0; intento < 2; intento++) {
    if (intento) await new Promise((ok) => setTimeout(ok, 2500));
    if (resta() < 25_000) return null;
    let r: Response;
    try {
      r = await fetchT(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent?key=${GEMINI}`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig: { temperature: 0.1, responseMimeType: "application/json", maxOutputTokens: 8000 } }),
      }, 30_000);
    } catch (e) { ult.push(`${m}: sin respuesta`); break; }
    const tx = await r.text();
    if (r.ok) { MOD.ok = m; IA.usada = "gemini:" + m; const j = JSON.parse(tx); return (j.candidates?.[0]?.content?.parts ?? []).map((p: any) => p.text ?? "").join(""); }
    if (MOD.ok === m) MOD.ok = "";
    let msg = tx; try { msg = JSON.parse(tx)?.error?.message ?? tx; } catch { /* texto */ }
    ult.push(`${m} ${r.status}: ${String(msg).slice(0, 60)}`);
    if (r.status === 404 || r.status === 400) { MUERTO.add(m); break; }
    if (r.status === 429) break; // sin cupo hoy: siguiente modelo
    if (r.status === 401 || r.status === 403) return null; // clave mala: pasa a los otros proveedores
    if (r.status !== 503) break;
  }
  return null;
}
// v8.5: la IA pasa por ia-router (solo modelos GRATIS, presupuesto USD 0, registro de tokens y cuotas).
// Si el router no responde, último recurso: la capa gratuita de Gemini directa. Nunca modelos de pago.
const ROUTER = { token: "" };
async function gemini(prompt: string, tarea = "extraccion"): Promise<string> {
  const ult: string[] = [];
  if (!ROUTER.token) { try { const { data } = await svc().from("app_config").select("valor").eq("clave", "cron_token").maybeSingle(); ROUTER.token = String(data?.valor ?? ""); } catch { /* sin token */ } }
  if (ROUTER.token && resta() > 20_000) {
    try {
      const r = await fetchT(`${Deno.env.get("SUPABASE_URL")}/functions/v1/ia-router`, { method: "POST", headers: { "Content-Type": "application/json", "x-cron-token": ROUTER.token },
        body: JSON.stringify({ chat: { prompt, tarea, json: true, max_tokens: 8000, funcion: "prospeccion-agente", limite_ms: Math.max(15_000, resta() - 8000) } }) }, resta() - 3000);
      const j = await r.json();
      if (j?.ok && j.texto) { IA.usada = `${j.proveedor}:${j.modelo}`; return j.texto; }
      ult.push("router: " + String(j?.error ?? r.status).slice(0, 300));
    } catch (e) { ult.push("router: " + String((e as Error)?.message ?? e).slice(0, 100)); }
  }
  const g = await geminiSolo(prompt, ult); if (g) return g;
  throw new Error("IA gratis no disponible: " + ult.join(" | ").slice(0, 600));
}

// ---------- utilidades ----------
const norm = (s: any) => String(s ?? "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\b(spa|s\.?a\.?|ltda\.?|limitada|eirl|e\.i\.r\.l\.?)\b/g, "").replace(/[^a-z0-9]+/g, " ").trim();
const SOCIAL = /(facebook|instagram|linkedin|tiktok|youtube|twitter|x\.com|wa\.me|whatsapp|google\.|goo\.gl|scribd|issuu|yumpu)/i;
const PORTAL = /(mercadopublico|chilecompra|\.gob\.cl|\.gov|wikipedia|paginasamarillas|amarillas|cylex|infoisinfo|guiaempresa|genealog|empresite|datos\.|boletin|diario|emol|biobiochile|latercera|cooperativa|elmostrador|t13|24horas|archdaily|plataformaarquitectura|tripadvisor|booking|expedia|airbnb|despegar|yapo|mercadolibre|portalinmobiliario|toctoc|sernapesca|salmonexpert|aqua\.cl|mundoacuicola|revista|noticia|news|prensa|\.pdf)/i;
// medios, portales, guías y directorios: informan de la empresa, pero sus correos y teléfonos son de ellos
const MEDIO = /(portal|noticia|news|diario|revista|prensa|periodico|magazine|guia|directorio|turismo|visit|reporte|minero|mineria|mining|editorial|radio|tv\b|blog|wiki|chileweb|chiloeweb|direcmin|codexverde|energiminas|bnamericas|rumbominero|elmercurio|df\.cl|emol|latercera|biobio|cooperativa|eldinamo|elmostrador|cnnchile|t13|24horas|mch\.cl|revistaei|nuevamineria|mineriachilena)/i;
// el correo es del mismo dominio que la web propia (raíz: minerazaldivar.cl = web.minerazaldivar.cl)
const raiz = (d: string) => d.split(".").slice(-(/\.(com|co|gob|org|net)\.[a-z]{2}$/.test(d) ? 3 : 2)).join(".");
const mismoDominio = (c: string, web: string) => { const dc = String(c ?? "").split("@")[1] ?? ""; const dw = web ? dominio(web) : ""; return !!dc && !!dw && raiz(dc) === raiz(dw); };
const esMedio = (u: string, empresa = "") => { const d = dominio(u); if (!d) return false; if (PORTAL.test(u)) return true; const m = d.match(MEDIO); if (!m) return false; return !(norm(empresa).replace(/ /g, "").includes(m[0].toLowerCase()) && webDeEmpresa(u, empresa)); };
const correoDeEmpresa = (c: string, empresa: string, web: string) => { const d = c.split("@")[1] ?? ""; if (MEDIO.test(d) && !webDeEmpresa("https://" + d, empresa)) return false; return /^(gmail|hotmail|outlook|yahoo|live|icloud)\./.test(d) || (!!web && d.endsWith(dominio(web).replace(/^[^.]+\.(?=[^.]+\.[^.]+$)/, ""))) || webDeEmpresa("https://" + d, empresa); };
function webDeEmpresa(u: string, empresa: string, lugar = "") { // la web solo cuenta si el dominio se parece al nombre de la empresa
  const d = dominio(u); if (!d || SOCIAL.test(u) || PORTAL.test(u)) return false;
  const base = d.split(".").filter((l) => l.length >= 4 && !/^(www|blog|tienda|shop)$/.test(l)).join(" ").replace(/-/g, "");
  const ts = norm(empresa).split(" ").filter((t) => t.length >= 4 && !["constructora", "inmobiliaria", "arquitectura", "arquitectos", "ingenieria", "servicios", "chile", "hotel", "lodge", "aguas", "agua", "sanitaria", "sanitarias", "planta", "proyecto", "proyectos", "empresa", "empresas", "sociedad", "grupo", "desarrollo", "desarrollos", "energia", "solar", "minera", "inversiones", "comercial", "industrial", "parque", "condominio", "loteo", "hacienda", "agricola", "forestal", "sur", "norte", "andes", "pacifico", "nacional", "holding", "capital", "minero", "mineros", "mineria", "portal", "chilena", "chileno", "patagonia", "turismo"].includes(t) && !norm(lugar).split(" ").includes(t));
  if (!base || !ts.length) return false; // solo palabras distintivas (no genéricas ni el nombre de la comuna)
  return ts.some((t) => base.includes(t) || base.split(" ").some((b) => b.length >= 5 && t.includes(b))) || (ts[0] === norm(empresa).split(" ")[0] && base.includes(norm(empresa).replace(/ /g, "").slice(0, 8)));
}
function dominio(u: string) { try { const h = new URL(u.startsWith("http") ? u : "https://" + u).hostname.toLowerCase().replace(/^www\./, ""); return h; } catch { return ""; } }
const EMAIL = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi;
const MAL_CORREO = /^(legal|privacy|privacidad|noreply|no-reply|rrhh|recursoshumanos|example|test|sentry|wix|u00)/i;
function correoValido(c: string) { c = c.trim().toLowerCase(); return /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(c) && !MAL_CORREO.test(c) && !/\.(png|jpg|jpeg|gif|webp|svg)$/.test(c) && !/(sentry|wixpress|example\.com|domain\.com)/.test(c); }
const COMPETIDOR = /(dise[nñ]amos|fabricamos|instalamos|ofrecemos|proveemos|desarrollamos|somos especialistas|nos especializamos|empresa especialista|soluciones? (integrales? )?(en|de|para))[^.]{0,90}(plantas? de tratamiento|ptas|aguas servidas|aguas residuales|riles|tratamiento de aguas|biodigestor|fosas? s[eé]ptica)/i;
const OFRECE = /^(ofrece|provee|presta|desarrolla|dise[nñ]a|fabrica|vende|comercializa|opera plantas|es (un |una )?(proveedor|competidor|empresa (de|que) (tratamiento|ingenier)))/i;
const fonoLimpio = (t: string) => { const d = String(t ?? "").replace(/[^\d+]/g, ""); return d.replace(/\D/g, "").length >= 8 ? String(t).trim() : ""; };
const hoyChile = () => new Date(Date.now() - 3 * 3600e3);

async function correoDesdeWeb(url: string): Promise<string> {
  if (!url || SOCIAL.test(url) || resta() < 25_000) return "";
  const base = url.startsWith("http") ? url : "https://" + url;
  for (const p of ["", "/contacto", "/contact"]) {
    try {
      const u = p ? new URL(p, base).toString() : base;
      const r = await fetchT(u, { headers: { "User-Agent": "Mozilla/5.0 HidroFreshProspeccion" } }, 6000);
      if (!r.ok) continue;
      const html = (await r.text()).slice(0, 400_000);
      const dom = dominio(base);
      const cs = [...new Set((html.match(EMAIL) ?? []).map((x) => x.toLowerCase()))].filter(correoValido);
      const mejor = cs.find((c) => c.endsWith("@" + dom) || c.split("@")[1]?.endsWith(dom)) ?? cs[0];
      if (mejor) return mejor;
    } catch { /* sitio caído o lento */ }
  }
  return "";
}

// v7.5: lee la web de la empresa (inicio y contacto) y saca correos, teléfonos y WhatsApp
const PREF_CORREO = /^(ventas|comercial|contacto|contact|info|informaciones|administracion|gerencia|operaciones|mantencion|proyectos|adquisiciones|compras)@/;
const MAL_RAMA = /^(reservas?|reservations?|booking|bookings|recepcion|frontdesk|rrhh|postulaciones|trabaja|empleos|cv)@/;
function fonoCL(d: string) { d = d.replace(/\D/g, ""); if (d.startsWith("56")) d = d.slice(2); if (d.length === 8 && /^[2-7]/.test(d)) d = "2" + d; return d.length === 9 ? "+56 " + (d[0] === "9" ? `9 ${d.slice(1, 5)} ${d.slice(5)}` : `${d.slice(0, d[0] === "2" ? 1 : 2)} ${d.slice(d[0] === "2" ? 1 : 2, -4)} ${d.slice(-4)}`) : ""; }
async function datosDesdeWeb(url: string) {
  const out = { correos: [] as string[], telefonos: [] as string[], whatsapp: "" };
  if (!url || SOCIAL.test(url) || resta() < 20_000) return out;
  const base = url.startsWith("http") ? url : "https://" + url;
  for (const ruta of ["", "/contacto", "/contact", "/contactanos", "/contactenos"]) {
    if (resta() < 15_000) break;
    try {
      const u = ruta ? new URL(ruta, base).toString() : base;
      const r = await fetchT(u, { headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124 Safari/537.36", "Accept-Language": "es-CL,es" } }, 8000);
      if (!r.ok) continue;
      const html = (await r.text()).slice(0, 800_000).replace(/\\u002F/gi, "/").replace(/&#43;|%2B/gi, "+").replace(/&nbsp;|\\u00a0/gi, " ");
      for (const c of html.match(EMAIL) ?? []) { const e = c.toLowerCase(); if (correoValido(e) && !out.correos.includes(e)) out.correos.push(e); }
      const wa = html.match(/(?:wa\.me\/|whatsapp\.com\/send\/?\?phone=|wa\.link\/)\+?(\d{8,13})/i);
      if (wa && !out.whatsapp) out.whatsapp = fonoCL(wa[1]);
      const txt = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ");
      for (const m of [...html.matchAll(/tel:\+?([\d\s().-]{8,18})/gi), ...txt.matchAll(/\+?56[\s.-]?\(?(?:\d[\s.)-]{0,2}){8}\d(?!\d)/g)]) {
        const f = fonoCL(m[1] ?? m[0]); if (f && !out.telefonos.includes(f)) out.telefonos.push(f);
        if (!out.whatsapp && f.startsWith("+56 9")) { const i = (m.index ?? 0), ctx = (m[1] ? html : txt).slice(Math.max(0, i - 120), i + 120); if (/whats ?app|wsp/i.test(ctx)) out.whatsapp = f; }
      }
    } catch { /* sitio caído o lento */ }
    if (out.whatsapp && out.correos.length && out.telefonos.length) break;
  }
  return out;
}
// el mejor correo para vender: de la empresa, preferir ventas/contacto; evitar reservas, rrhh, etc.
function mejorCorreo(cs: string[], empresa: string, web: string) {
  const ok = cs.filter((c) => correoDeEmpresa(c, empresa, web));
  return ok.find((c) => PREF_CORREO.test(c)) ?? ok.find((c) => !MAL_RAMA.test(c)) ?? ok[0] ?? "";
}
async function completarDesdeWeb(p: any) {
  const u: any = {}; if (!p.web) return u;
  const d = await datosDesdeWeb(p.web);
  const c = mejorCorreo(d.correos, p.empresa, p.web);
  if (c && (!p.correo || (MAL_RAMA.test(p.correo) && !MAL_RAMA.test(c)))) u.correo = c;
  if (d.whatsapp && !p.whatsapp) u.whatsapp = d.whatsapp;
  const t0 = String(p.telefono ?? "").replace(/\D/g, "").slice(-8);
  const otros = d.telefonos.filter((t) => t.replace(/\D/g, "").slice(-8) !== t0);
  if (!p.telefono && d.telefonos[0]) u.telefono = d.telefonos[0];
  else if (!p.telefono2 && otros[0]) u.telefono2 = otros[0];
  u.web_revisada_en = new Date().toISOString();
  return u;
}

// ---------- v7: dos ramas ----------
const PAR: Record<string, number | null> = {};
async function cargarParametros(sb: any) {
  const { data } = await sb.from("parametros_rama").select("clave,valor");
  for (const x of data ?? []) PAR[x.clave] = x.valor === null ? null : Number(x.valor);
}
const par = (k: string, d: number) => (PAR[k] ?? d);
const TIPOS = ["apr", "hotel", "campamento", "agro", "industria", "condominio", "proyecto_inmobiliario", "proyectista", "otro"];
const ETAPAS = ["idea", "anteproyecto", "seia", "aprobado", "permiso", "obra", "preventa", "operando"];
const entero = (v: any) => { const n = Math.round(Number(String(v ?? "").replace(/[^\d.,]/g, "").replace(/\.(?=\d{3}\b)/g, "").replace(",", "."))); return Number.isFinite(n) && n > 0 && n < 1e6 ? n : null; };
// la frase de evidencia tiene que estar de verdad en la fuente (al menos 60% de sus palabras significativas)
function evidenciaOk(ev: string, crudo: string) {
  const ps = norm(ev).split(" ").filter((w) => w.length >= 4); if (ps.length < 2) return false;
  const c = norm(crudo); return ps.filter((w) => c.includes(w)).length / ps.length >= 0.6;
}
const r1 = (x: number) => Math.round(x * 10) / 10;
function calcularRama1(r: any) {
  const t = r.tipo_instalacion ?? "otro";
  const MIN: Record<string, number> = { apr: 50, hotel: 20, campamento: 50, agro: 30, industria: 30, condominio: 10, otro: 20 };
  let n = r.n_base ?? (t === "condominio" ? r.viviendas : null); r.consumo_estimado = !n; if (!n) n = MIN[t] ?? 20;
  const q = t === "apr" ? n * par("personas_arranque", 4) * par("dotacion_apr", 150)
    : t === "hotel" ? n * par("ocupacion_hotel", 0.6) * par("dotacion_huesped", 200)
    : t === "campamento" ? n * par("dotacion_campamento", 150)
    : t === "condominio" ? n * par("personas_vivienda", 4) * par("dotacion_condominio", 180)
    : n * par("dotacion_personal", 80);
  r.caudal_m3d = r1(q / 1000);
  // cloro en pastillas (balde Hidro Fresh) y bacterias en litros, con valor mensual
  const dosis = t === "apr" ? par("dosis_cloro_potable", 2) : par("dosis_cloro_efluente", 8);
  const pg = par("peso_tableta_g", 144), conc = par("conc_pastilla", 0.65);
  const pastillas = Math.max(1, Math.ceil((r.caudal_m3d * dosis * 30) / (pg * conc)));
  r.cloro_kg_mes = r1((pastillas * pg) / 1000);
  r.pastillas_mes = pastillas;
  // bacterias: 1 L por cada 2.600 L de volumen de la planta o fosa al mes (volumen ≈ 2 días de caudal); mínimo 1 L (fosa de 2.600 L)
  r.bacterias_kg_mes = t === "apr" ? null : r1(Math.max(1, (r.caudal_m3d * par("dias_volumen_planta", 2) * 1000) / par("litros_agua_por_litro_bacteria", 2600)));
  const valor = pastillas * par("precio_tableta_cloro", 3500) + (r.bacterias_kg_mes ?? 0) * par("precio_bacterias_litro", 35000);
  r.valor_mes = Math.round(valor / 1000) * 1000;
  const plan = t === "apr" || r.valor_mes > 400000 ? ["Contrato: suministro mensual + mantención", 1] as const : r.valor_mes >= 100000 ? ["Estándar: despacho cada 2 meses + 1 visita al año", 2] as const : ["Básico: despacho cada 3 meses", 3] as const;
  // formato de despacho: balde 20 kg (144 tabletas) y balde 5 kg (32 tabletas)
  const u20 = par("unidades_balde_cloro", 144), u5 = par("unidades_balde5_cloro", 32);
  const tot = pastillas * plan[1]; let b20 = Math.floor(tot / u20), b5 = Math.ceil((tot - b20 * u20) / u5);
  if (b5 * u5 > u20 * 0.6) { b20++; b5 = 0; }
  const fmt = [b20 ? `${b20} balde${b20 > 1 ? "s" : ""} de 20 kg` : "", b5 ? `${b5} balde${b5 > 1 ? "s" : ""} de 5 kg` : ""].filter(Boolean).join(" + ");
  const det = `~${pastillas} pastillas de cloro${r.bacterias_kg_mes ? ` y ${String(r.bacterias_kg_mes).replace(".", ",")} L de bacterias` : ""} al mes (~$${r.valor_mes.toLocaleString("es-CL")} + IVA; ${fmt} por despacho)`;
  r.plan_sugerido = plan[0] + " · " + det;
}
function calcularRama2(r: any) {
  const viv = r.viviendas; if (!viv) { r.planta_sugerida = null; return; }
  r.caudal_m3d = r1((viv * par("personas_vivienda_r2", 5) * par("dotacion_condominio", 180)) / 1000);
  const q = r.caudal_m3d;
  r.planta_sugerida = q <= 10 ? "Planta compacta (≤ 10 m³/día)" : q <= 50 ? "HF 50 NGD (modular, hasta 50 m³/día)" : q <= 150 ? `${Math.ceil(q / 50)} módulos HF 50 NGD en paralelo` : "Proyecto de ingeniería a medida (> 150 m³/día)";
}
const PREMIUM = /(puc[oó]n|villarrica|lic[aá]n ray|co[ñn]aripe|panguipulli|ranco|frutillar|puerto varas|llanquihue|rapel|vichuqu[eé]n|zapallar|cachagua|matanzas|pichilemu|chicureo|colina)/i;
function puntuar(r: any, agente: string) {
  let s = 0;
  if (r.rama === 1) {
    s += (r.correo ? 20 : 0) + (r.telefono ? 20 : 0);
    s += r.consumo_estimado ? 5 : (r.valor_mes ?? 0) > 400000 ? 25 : (r.valor_mes ?? 0) >= 100000 ? 15 : 5;
    if (r.tipo_instalacion === "apr" || agente === "seremi" || agente === "sma") s += 20;
    if (/(planta|fosa|pozo|apr|agua potable rural|tratamiento|riles|cloraci)/i.test(r.rama_evidencia ?? "")) s += 20;
  } else {
    s += (r.correo ? 15 : 0) + (r.telefono ? 15 : 0) + (r.contacto ? 10 : 0);
    s += (r.viviendas ?? 0) > 50 || (r.inversion_usd ?? 0) > 3e6 ? 25 : (r.viviendas ?? 0) >= 12 ? 15 : 0;
    s += ["seia", "aprobado", "permiso"].includes(r.etapa) ? 25 : r.etapa === "obra" ? 10 : r.etapa ? 5 : 0;
    if (agente === "lagos" || PREMIUM.test(`${r.comuna ?? ""} ${r.proyecto ?? ""}`)) s += 10;
    if (["lagos", "sea", "sma", "chicureo"].includes(agente)) s += 10;
  }
  r.puntaje = Math.min(100, s);
  r.prioridad = s >= 70 ? "Alta" : s >= 40 ? "Media" : "Baja";
}

// ---------- un agente ----------
async function correrAgente(sb: any, ag: any, zonaIdx?: number) {
  const ej: any = { agente: ag.slug, inicio: new Date().toISOString() };
  try {
    await cargarClaves(sb);
    await cargarParametros(sb);
    const dia = Math.floor(hoyChile().getTime() / 864e5);
    const zonas: string[] = ag.zonas?.length ? ag.zonas : [""];
    let zi = ((zonaIdx ?? dia) % zonas.length + zonas.length) % zonas.length;
    // v8.8: si Google Maps (Apify) ya dejó lugares listos para alguna zona de este agente, se corre ESA zona
    // (antes los agentes que no corren a diario nunca usaban lo pedido: al volver les tocaba otra zona)
    if (zonaIdx === undefined && MAPS_AG.includes(ag.slug)) {
      const { data: lc } = await sb.from("mapas_cache").select("zona").eq("agente", ag.slug).eq("estado", "listo").order("id", { ascending: true }).limit(10);
      const k = (lc ?? []).map((x: any) => zonas.indexOf(x.zona)).find((i: number) => i >= 0);
      if (k !== undefined) zi = k;
    }
    const zona = zonas[zi];
    ej.zona = zona;

    // 1) búsquedas en Google
    const res: any[] = []; const usados = new Set<string>();
    const cons: string[] = (ag.consultas ?? []) as string[];
    for (let qi = 0; qi < cons.length; qi++) { const rr = await buscar(sb, cons[qi].replaceAll("{zona}", zona), usados); for (const x of rr) (x as any).q ??= qi; res.push(...rr); }
    if (MAPS_AG.includes(ag.slug)) {
      // v8.2: lugares de Apify ya recogidos para esta zona; si no hay, Serper (Maps) en el momento. Y deja pedida la próxima zona.
      let mp: R[] = [];
      const { data: mc } = await sb.from("mapas_cache").select("id,items").eq("agente", ag.slug).eq("zona", zona).eq("estado", "listo").order("id", { ascending: false }).limit(1);
      if (mc?.[0]?.items?.length) { mp = mc[0].items; usados.add("Google Maps (Apify)"); await sb.from("mapas_cache").update({ estado: "usado", usado_en: new Date().toISOString() }).eq("id", mc[0].id); }
      else { mp = await mapas(sb, qMaps(ag, zona)); if (mp.length) usados.add("Google Maps"); }
      for (const x of mp) (x as any).q ??= "maps";
      if (mp.length) res.unshift(...mp); // primero: traen teléfono
      await apifyPedir(sb, ag, zonas[(zi + 1) % zonas.length]);
    }
    ej.buscador = [...usados].join(" + ");
    const vistos = new Set<string>();
    const fuentes = res.filter((r) => { const k = (r.link || r.titulo); if (!k || vistos.has(k)) return false; vistos.add(k); return true; }).slice(0, 60);
    ej.resultados_google = fuentes.length;
    // v8.6: rendimiento por consulta (para que el coordinador sepa qué consulta trae prospectos)
    const porQ: Record<string, any> = {}; const qDe = new Map<any, any>();
    const pq = (k: any) => (porQ[String(k ?? "?")] ??= { consulta: k === "maps" ? "Google Maps" : typeof k === "number" ? cons[k] : "?", resultados: 0, propuestos: 0, nuevos: 0 });
    for (const f of fuentes) pq((f as any).q).resultados++;
    ej.por_consulta = Object.values(porQ);

    // 2) lo que ya tenemos (para no repetir)
    const { data: ya } = await sb.from("prospectos").select("empresa").eq("agente", ag.slug).order("hallado_en", { ascending: false }).limit(250);
    const yaNombres = (ya ?? []).map((x: any) => x.empresa);

    // 3) Gemini selecciona y estructura (solo con lo encontrado)
    const prompt = `Eres un analista comercial de Hidro Fresh (Chile), empresa que diseña, instala y mantiene plantas de tratamiento de aguas servidas (PTAS), fosas, bombas, cloración y entrega planos AutoCAD, memoria técnica y memoria de cálculo. También vende cloro en pastillas y bacterias para plantas a instalaciones fuera del radio urbano.
SECTOR OBJETIVO: ${ag.sector}
OBJETIVO: ${ag.objetivo}
ZONA DE HOY: ${zona || "Chile"}

Abajo van resultados de Google (cada uno con id). Selecciona hasta ${ag.cantidad} EMPRESAS u OFICINAS REALES que sean prospectos para Hidro Fresh.
REGLAS ESTRICTAS:
- Usa SOLO información que aparezca en los resultados. No inventes nombres, correos, teléfonos ni direcciones. Si un dato no aparece, déjalo "".
- Descarta: portales, directorios, diarios, ${ag.incluir_publicos ? "" : "organismos públicos, "}competidores que fabrican PTAS, publicaciones sin empresa identificable, y estas empresas que YA tenemos: ${yaNombres.slice(0, 200).join("; ") || "(ninguna)"}.
- COMPETIDORES (descártalos siempre${["proyectistas", "constructoras"].includes(ag.slug) ? "; los proyectistas, arquitectos y oficinas de ingeniería que DISEÑAN proyectos SÍ son prospectos" : ""}): toda empresa que OFRECE o VENDE plantas de tratamiento, PTAS, tratamiento de aguas o riles, fosas, biodigestores, cloración, operación sanitaria, ingeniería sanitaria o arriendo de baños; también empresas sanitarias. Un prospecto es quien NECESITA esos servicios, no quien los presta.
- "oportunidad" describe lo que la empresa NECESITA (nunca lo que ofrece o hace como servicio).
- "fuente_id" debe ser el id del resultado de donde sacaste la empresa.
- "oportunidad": 1 frase concreta de por qué podría necesitar a Hidro Fresh.
- "prioridad": Alta / Media / Baja según qué tan clara es la necesidad.
- "rama": 1 si es una instalación QUE YA OPERA fuera de la ciudad y trata su agua (APR, hotel, viña, packing, planta, campamento, condominio habitado con planta o fosa): necesita insumos (cloro, bacterias) y mantención. 2 si es un PROYECTO en idea, evaluación, permiso, preventa o construcción que necesitará una planta de tratamiento, o una oficina que diseña esos proyectos. Agente actual: rama ${ag.rama_default ?? "según la evidencia"} por defecto.
- "rama_evidencia": copia TEXTUAL una frase corta (5 a 15 palabras) del resultado que justifica la rama. Si no hay, "".
- "tipo_instalacion": uno de ${TIPOS.join(", ")}.
- "n_base": número de camas, arranques, trabajadores o familias SOLO si aparece en el resultado; si no, null.
- "viviendas": número de casas, lotes o departamentos del proyecto SOLO si aparece; si no, null.
- "etapa": uno de ${ETAPAS.join(", ")}, o null si no se sabe.
- "inversion_usd": monto de inversión en dólares SOLO si aparece (convierte MMUS$ a número); si no, null.
- "descartes": cuenta cuántos resultados descartaste por cada motivo.
Responde SOLO JSON: {"descartes":{"ya_tenemos":0,"portal_medio_directorio":0,"competidor":0,"organismo_publico":0,"sin_empresa_identificable":0,"fuera_de_sector":0},"prospectos":[{"empresa":"","proyecto":"","rama":1,"rama_evidencia":"","tipo_instalacion":"","n_base":null,"viviendas":null,"etapa":null,"inversion_usd":null,"contacto":"","cargo":"","region":"","comuna":"","direccion":"","telefono":"","correo":"","web":"","tipo":"","oportunidad":"","prioridad":"","fuente_id":0}]}

RESULTADOS:
${fuentes.map((f, i) => `[${i}] ${f.titulo} | ${f.link} | ${f.texto}`).join("\n")}`;
    let lista: any[] = [];
    const leer = (tx: string) => { const j = JSON.parse(tx.replace(/^```json\s*|```$/g, "")); return { l: Array.isArray(j) ? j : (j.prospectos ?? []), d: Array.isArray(j) ? null : (j.descartes ?? null) }; };
    const tx = await gemini(prompt);
    try { const r = leer(tx); lista = r.l; ej.descartes_ia = r.d; } catch { throw new Error("La IA no devolvió JSON válido (" + (IA.usada || "?") + ")"); }
    // v8.7: segunda opinión. Gemini lite a veces responde {"prospectos":[]} en <1 s con 40-60 resultados (lagos, chicureo, sea).
    // Se repite sin la lista de exclusión (los duplicados se filtran abajo por clave y nombre) y con criterio amplio.
    if (!lista.length && fuentes.length >= 25 && resta() > 60_000) {
      const p2 = prompt.replace(/, y estas empresas que YA tenemos: [^\n]*\./, ".")
        .replace("REGLAS ESTRICTAS:", "REGLAS ESTRICTAS (si una empresa u oficina real del sector podría necesitar a Hidro Fresh aunque la necesidad no sea explícita, inclúyela con prioridad Baja):");
      try { const r = leer(await gemini(p2)); lista = r.l; ej.segunda_opinion = lista.length; if (r.d) ej.descartes_ia = { ...r.d, segunda: true }; } catch { ej.segunda_opinion = -1; }
    }
    ej.propuestos = lista.length;

    // 4) validación dura (lo que la IA no puede saltarse)
    const filas: any[] = []; let descartados = 0; const competidores: string[] = [];
    for (const p of lista.slice(0, ag.cantidad + 5)) {
      const f = fuentes[Number(p.fuente_id)];
      if (f) pq((f as any).q).propuestos++;
      const empresa = String(p.empresa ?? "").trim();
      if (!f || !empresa || empresa.length < 3) { descartados++; continue; }
      const crudo = `${f.titulo} ${f.link} ${f.texto}`.toLowerCase();
      let web = "";
      if (f.telefono !== undefined && f.link && !SOCIAL.test(f.link) && !esMedio(f.link, empresa)) web = f.link; // Google Maps: web oficial del lugar
      else for (const w of [String(p.web || "").trim(), f.link]) if (w && webDeEmpresa(w, empresa) && !esMedio(w, empresa)) { web = w; break; }
      let correo = String(p.correo ?? "").trim().toLowerCase();
      if (correo && (!correoValido(correo) || !crudo.includes(correo))) correo = ""; // solo si aparece literal
      let telefono = fonoLimpio(f.telefono || p.telefono);
      if (telefono && !f.telefono && !crudo.replace(/\D/g, "").includes(telefono.replace(/\D/g, "").slice(-8))) telefono = "";
      // la fuente es un diario, portal, guía o documento público: sus correos y teléfonos NO son de la empresa (se busca su web propia más abajo)
      if (f.telefono === undefined && f.link && !webDeEmpresa(f.link, empresa) && (esMedio(f.link, empresa) || /\.gob\.cl|\.pdf/i.test(f.link))) { if (!mismoDominio(correo, web)) correo = ""; telefono = ""; }
      if (ag.slug === "ruta5" && !telefono) { descartados++; continue; }
      // competidor: su propia web (o la fuente) dice que ofrece lo mismo que Hidro Fresh
      const propia = !!web && dominio(web) === dominio(f.link || "");
      if (!["proyectistas", "constructoras"].includes(ag.slug) && ((propia && COMPETIDOR.test(crudo)) || OFRECE.test(String(p.oportunidad ?? "")))) { descartados++; competidores.push(empresa); continue; }
      // rama: la IA propone, la evidencia debe estar en la fuente; si no, manda el tipo de agente
      const ev = String(p.rama_evidencia ?? "").slice(0, 240);
      const evOk = !!ev && evidenciaOk(ev, crudo);
      let rama = [1, 2].includes(Number(p.rama)) ? Number(p.rama) : (ag.rama_default ?? null);
      if (!evOk && ag.rama_default) rama = ag.rama_default;
      const extra = { rama, rama_evidencia: evOk ? ev : rama ? `(asignada por el agente ${ag.nombre})` : "(sin evidencia: revisar)", tipo_instalacion: TIPOS.includes(p.tipo_instalacion) ? p.tipo_instalacion : (ag.slug === "apr" ? "apr" : rama === 2 ? "proyecto_inmobiliario" : "otro"),
        n_base: entero(p.n_base), viviendas: entero(p.viviendas), etapa: ETAPAS.includes(p.etapa) ? p.etapa : null, inversion_usd: Number(p.inversion_usd) > 1000 ? Math.round(Number(p.inversion_usd)) : null };
      // números solo si aparecen en la fuente
      if (extra.n_base && !crudo.replace(/\D/g, " ").split(" ").includes(String(extra.n_base))) extra.n_base = null;
      if (extra.viviendas && !crudo.replace(/\D/g, " ").split(" ").includes(String(extra.viviendas))) extra.viviendas = null;
      filas.push({ ...extra, empresa, proyecto: p.proyecto ? String(p.proyecto).slice(0, 200) : null, contacto: p.contacto || null, cargo: p.cargo || null, region: p.region || null, comuna: p.comuna || null, direccion: f.direccion || p.direccion || null, telefono: telefono || null, correo: correo || null, web: web || null, tipo: p.tipo || null, oportunidad: p.oportunidad || null, prioridad: ["Alta", "Media", "Baja"].includes(p.prioridad) ? p.prioridad : "Media", fuente: f.link || null });
      qDe.set(filas[filas.length - 1], (f as any).q);
    }

    // 4b) agentes con "enriquecer": busca el contacto de los que llegaron sin web, correo ni teléfono (1 búsqueda c/u)
    {
      let n = 0; const tope = Math.max(3, ag.enriquecer ?? 0);
      for (const r of filas) {
        if (n >= tope || resta() < 45_000) break;
        if (r.web) continue; // sin web propia: buscarla (aunque traiga datos de un medio)
        n++;
        try {
          const rs = await buscar(sb, `${r.empresa} sitio web oficial contacto Chile`, new Set());
          for (const x of rs) {
            if (!x.link || esMedio(x.link, r.empresa) || !webDeEmpresa(x.link, r.empresa, `${r.comuna ?? ""} ${r.region ?? ""} ${ag.zonas?.join(" ") ?? ""}`)) continue; // solo datos de la web propia de la empresa
            const crudo = `${x.titulo} ${x.texto}`.toLowerCase();
            if (!r.web) r.web = "https://" + dominio(x.link);
            if (!r.correo) { const c = (crudo.match(EMAIL) ?? []).find((c) => correoValido(c) && c.split("@")[1]?.endsWith(dominio(r.web ?? "").replace(/^[^.]+\.(?=[^.]+\.[^.]+$)/, ""))); if (c) r.correo = c; }
            if (!r.telefono) { const t = crudo.match(/(\+?56[\s-]?)?(9[\s-]?\d{4}[\s-]?\d{4}|2[\s-]?\d{4}[\s-]?\d{4})/); if (t) r.telefono = t[0].trim(); }
          }
        } catch (_) { /* sin buscador: queda sin contacto */ }
      }
      ej.enriquecidos = n;
    }

    // 5) completar correo desde la web de la empresa (gratis)
    for (const r of filas) {
      if (r.correo && !correoDeEmpresa(r.correo, r.empresa, r.web ?? "")) r.correo = null; // correo de un diario o portal
      if (r.web && resta() > 30_000) Object.assign(r, await completarDesdeWeb(r)); // correo, WhatsApp y teléfonos de su propia web
    }

    // 6) puntaje, clave de duplicado e inserción
    for (const r of filas) {
      const d = r.web && !SOCIAL.test(r.web) ? dominio(r.web) : "";
      r.clave = d ? "web:" + d : r.correo ? "mail:" + r.correo : "nom:" + norm(r.empresa);
      if (r.rama === 1) calcularRama1(r); else if (r.rama === 2) calcularRama2(r);
      if (r.rama) puntuar(r, ag.slug); else r.puntaje = (r.correo ? 35 : 0) + (r.telefono ? 25 : 0) + (r.web ? 15 : 0) + (r.contacto ? 10 : 0);
      r.estado = r.correo || r.telefono ? "Nuevo" : "Sin contacto";
      r.agente = ag.slug; r.origen = "agente";
    }
    for (const r of filas) { delete r.pastillas_mes; delete r.valor_mes; }
    let unicas = [...new Map(filas.map((r) => [r.clave, r])).values()];
    // lista de no contactar (correo, teléfono, dominio o empresa)
    const { data: nc } = await sb.from("no_contactar").select("valor");
    const bloq = new Set((nc ?? []).map((x: any) => String(x.valor).toLowerCase()));
    const fonoN = (t: any) => String(t ?? "").replace(/\D/g, "").slice(-8);
    const antes = unicas.length;
    unicas = unicas.filter((r) => !(bloq.has(String(r.correo ?? "").toLowerCase()) || (r.telefono && bloq.has(fonoN(r.telefono))) || (r.web && bloq.has(dominio(r.web))) || bloq.has(norm(r.empresa))));
    ej.bloqueados = antes - unicas.length;
    if (competidores.length) { await sb.from("no_contactar").upsert(competidores.map((e) => ({ valor: norm(e), tipo: "empresa", motivo: "Competencia (detectada por el agente)" })), { onConflict: "valor", ignoreDuplicates: true }); }
    // también evita repetir por nombre parecido
    const { data: nomb } = await sb.from("prospectos").select("clave,empresa").limit(5000);
    const nombres = new Set((nomb ?? []).map((x: any) => norm(x.empresa)));
    const nuevasFilas = unicas.filter((r) => !nombres.has(norm(r.empresa)));
    // duplicados: si el nuevo trae un dato que faltaba, completa el registro existente (nunca pisa lo que ya tenía)
    let completados = 0;
    for (const r of unicas.filter((r) => nombres.has(norm(r.empresa)) || (nomb ?? []).some((x: any) => x.clave === r.clave))) {
      const { data: ex } = await sb.from("prospectos").select("id,clave,empresa,telefono,correo,web,proyecto,contacto,cargo,comuna,viviendas,etapa,n_base").eq("clave", r.clave).limit(1);
      let e = ex?.[0];
      if (!e) { const { data: ex2 } = await sb.from("prospectos").select("id,clave,empresa,telefono,correo,web,proyecto,contacto,cargo,comuna,viviendas,etapa,n_base").ilike("empresa", r.empresa.replace(/[%_]/g, "")).limit(1); e = ex2?.[0]; }
      if (!e) continue;
      const u: any = {};
      for (const k of ["telefono", "correo", "web", "proyecto", "contacto", "cargo", "comuna", "viviendas", "etapa", "n_base"]) if (!e[k] && r[k]) u[k] = r[k];
      if (Object.keys(u).length) { u.actualizado_en = new Date().toISOString(); await sb.from("prospectos").update(u).eq("id", e.id); completados++; }
    }
    ej.completados = completados;
    let nuevos = 0;
    if (nuevasFilas.length) {
      const { data: ins, error } = await sb.from("prospectos").upsert(nuevasFilas, { onConflict: "clave", ignoreDuplicates: true }).select("id,clave");
      if (error) throw new Error("Guardar: " + error.message);
      nuevos = ins?.length ?? 0;
      for (const x of ins ?? []) { const r = nuevasFilas.find((r: any) => r.clave === x.clave); if (r) pq(qDe.get(r)).nuevos++; }
    }
    Object.assign(ej, { nuevos, duplicados: filas.length - nuevos, descartados, ia: IA.usada, por_consulta: Object.values(porQ) });
    await sb.from("prospeccion_agentes").update({ ultima_ejecucion: new Date().toISOString(), ultimo_estado: `OK · ${zona} · ${nuevos} nuevos${IA.usada && !IA.usada.startsWith("gemini") ? " · IA de respaldo: " + IA.usada : ""}` }).eq("slug", ag.slug);
  } catch (e) {
    ej.error = e instanceof Error ? e.message : String(e);
    await sb.from("prospeccion_agentes").update({ ultima_ejecucion: new Date().toISOString(), ultimo_estado: "ERROR · " + ej.error.slice(0, 200) }).eq("slug", ag.slug);
  }
  ej.fin = new Date().toISOString();
  const { ia: _ia, ...ejDb } = ej;
  await sb.from("prospeccion_ejecuciones").insert(ejDb);
  return ej;
}

// ---------- buscar el contacto de UN prospecto (botón del dashboard) ----------
async function enriquecerUno(sb: any, id: number, telMalo: boolean) {
  await cargarClaves(sb);
  const { data: p } = await sb.from("prospectos").select("*").eq("id", id).single();
  if (!p) throw new Error("Prospecto no existe");
  const hoy = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
  const u: any = {};
  const tel0 = telMalo ? String(p.telefono ?? "").replace(/\D/g, "").slice(-8) : "";
  if (telMalo && p.telefono) { u.telefono = null; u.nota = `${hoy} · Teléfono ${p.telefono} no sirve` + (p.nota ? "\n" + p.nota : ""); p.telefono = null; }
  if (p.web && esMedio(p.web, p.empresa)) { u.web = null; p.web = null; }
  const { data: ncl } = await sb.from("no_contactar").select("valor");
  const bloq = new Set((ncl ?? []).map((x: any) => String(x.valor).toLowerCase()));
  const vetado = (c: string) => bloq.has(String(c).toLowerCase()) || bloq.has(String(c).split("@")[1] ?? "");
  if (p.correo && (!correoDeEmpresa(p.correo, p.empresa, p.web ?? "") || vetado(p.correo))) { u.correo = null; p.correo = null; }
  const lugar = [p.comuna, p.region].filter(Boolean).join(" ");
  const fuentes: R[] = [];
  const usados = new Set<string>();
  for (const q of [`${p.empresa} ${lugar} contacto teléfono correo`, `"${p.empresa}" ${p.proyecto ?? ""} gerente OR jefe OR administrador contacto`, `${p.empresa} sitio web oficial`, `${p.empresa} teléfono dirección guía de empresas`]) {
    if (resta() < 50_000) break;
    try { fuentes.push(...(await buscar(sb, q, usados))); } catch (_) { /* sin buscador */ }
  }
  const mp = await mapas(sb, `${p.empresa} ${p.comuna ?? p.region ?? ""}`.trim());
  fuentes.push(...mp);
  const vistos = new Set<string>(); const F = fuentes.filter((f) => { const k = f.link || f.titulo; if (!k || vistos.has(k)) return false; vistos.add(k); return true; }).slice(0, 30);
  const enc: any = {};
  if (F.length) {
    try {
      const tx = await gemini(`Busco el contacto PROPIO de la empresa "${p.empresa}"${p.proyecto ? " (" + p.proyecto + ")" : ""}${lugar ? " en " + lugar : ""}, Chile. De los resultados, elige SOLO datos que pertenezcan a ESA empresa (sirven su web, Google Maps, LinkedIn y guías o directorios de empresas como guiaminera o mercantil; NO sirven diarios, organismos públicos ni otra empresa con nombre parecido). Si hay varios teléfonos, prefiere el de la faena u oficina regional. No inventes nada: copia literal lo que aparece. Si no hay, deja "".
Responde SOLO JSON {"web":"","telefono":"","correo":"","contacto":"","cargo":"","fuente_id":-1}
RESULTADOS:
${F.map((f, i) => `[${i}] ${f.titulo} | ${f.link} | ${f.texto}`).join("\n")}`);
      const j = JSON.parse(tx.replace(/^```json\s*|```$/g, ""));
      const f = F[Number(j.fuente_id)];
      const crudo = f ? `${f.titulo} ${f.link} ${f.texto}`.toLowerCase() : F.map((x) => `${x.titulo} ${x.link} ${x.texto}`).join(" ").toLowerCase();
      const c = String(j.correo ?? "").trim().toLowerCase(); if (c && correoValido(c) && crudo.includes(c) && !vetado(c) && (mismoDominio(c, p.web ?? String(j.web ?? "")) || (!!f && webDeEmpresa(f.link, p.empresa) && correoDeEmpresa(c, p.empresa, f.link)))) enc.correo = c;
      const t = fonoLimpio(String(j.telefono ?? "")); if (t && crudo.replace(/\D/g, "").includes(t.replace(/\D/g, "").slice(-8))) enc.telefono = t;
      const w = String(j.web ?? "").trim(); if (w && !SOCIAL.test(w) && !esMedio(w, p.empresa) && crudo.includes(dominio(w))) enc.web = w.startsWith("http") ? w : "https://" + w;
      if (j.contacto && crudo.includes(String(j.contacto).toLowerCase().split(" ")[0])) { enc.contacto = String(j.contacto).slice(0, 120); enc.cargo = j.cargo ? String(j.cargo).slice(0, 120) : null; }
      if (f?.link) enc.fuente_contacto = f.link;
    } catch (_) { /* sigue con lo de Maps */ }
  }
  // Google Maps: si hay un lugar con nombre parecido, su teléfono y web son confiables
  const GEN = ["minera", "planta", "hotel", "sociedad", "compania", "empresa", "chile", "servicios", "agricola", "industrial", "comercial", "constructora", "inmobiliaria", "contractual", "nacional", "aguas"];
  const m = mp.find((x) => norm(x.titulo).split(" ").filter((w) => w.length > 4 && !GEN.includes(w)).some((w) => norm(p.empresa).includes(w)));
  if (m) { if (!enc.telefono && m.telefono) enc.telefono = m.telefono; if (!enc.web && m.link && !SOCIAL.test(m.link) && !esMedio(m.link, p.empresa)) enc.web = m.link; }
  if (tel0 && enc.telefono && String(enc.telefono).replace(/\D/g, "").slice(-8) === tel0) delete enc.telefono; // el mismo número malo
  for (const k of ["telefono", "correo", "web", "contacto", "cargo"]) if (!p[k] && enc[k]) u[k] = enc[k];
  const web = p.web || u.web;
  if (web) { const w = await completarDesdeWeb({ ...p, ...u, web }); if (w.correo && vetado(w.correo)) delete w.correo; for (const k of ["correo", "whatsapp", "telefono", "telefono2"]) if (w[k] && (!(u[k] ?? p[k]) || k === "correo")) u[k] = w[k]; u.web_revisada_en = w.web_revisada_en; }
  if (u.correo || u.telefono) { if (p.estado === "Sin contacto") u.estado = "Nuevo"; }
  const nuevos = Object.keys(u).filter((k) => !["nota", "estado", "web_revisada_en"].includes(k) && u[k]);
  if (Object.keys(u).length) { u.actualizado_en = new Date().toISOString(); await sb.from("prospectos").update(u).eq("id", id); }
  return { ok: true, encontrados: nuevos, prospecto: { ...p, ...u }, fuente: enc.fuente_contacto ?? null };
}

// ---------- v8: ficha "Preparar llamada" ----------
const textoPlano = (html: string) => html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<noscript[\s\S]*?<\/noscript>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
async function fichaLlamada(sb: any, id: number, forzar: boolean) {
  const { data: p } = await sb.from("prospectos").select("*").eq("id", id).single();
  if (!p) throw new Error("Prospecto no existe");
  if (!forzar && p.ficha_llamada && p.ficha_en && Date.now() - new Date(p.ficha_en).getTime() < 30 * 864e5) return { ok: true, ficha: p.ficha_llamada, ficha_en: p.ficha_en, cache: true };
  await cargarClaves(sb);
  const { data: ag } = await sb.from("prospeccion_agentes").select("nombre,sector,objetivo").eq("slug", p.agente).maybeSingle();
  let web = "";
  if (p.web && !SOCIAL.test(p.web)) {
    try { const r = await fetchT(p.web.startsWith("http") ? p.web : "https://" + p.web, { headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124 Safari/537.36", "Accept-Language": "es-CL,es" } }, 8000); if (r.ok) web = textoPlano((await r.text()).slice(0, 400_000)).slice(0, 3500); } catch { /* sin web */ }
  }
  let res: R[] = [];
  try { res = (await buscar(sb, `${p.empresa} ${p.comuna ?? p.region ?? ""} Chile`.trim(), new Set())).slice(0, 6); } catch { /* sin buscador */ }
  const datos = [
    `Empresa: ${p.empresa}`, p.proyecto ? `Proyecto: ${p.proyecto}` : "", p.contacto ? `Contacto: ${p.contacto}${p.cargo ? " (" + p.cargo + ")" : ""}` : "",
    `Ubicación: ${[p.comuna, p.region].filter(Boolean).join(", ") || "no se sabe"}`, p.tipo_instalacion ? `Tipo de instalación: ${p.tipo_instalacion}` : "",
    p.oportunidad ? `Por qué la encontró el agente: ${p.oportunidad}` : "", p.rama_evidencia ? `Evidencia: ${p.rama_evidencia}` : "",
    p.plan_sugerido ? `Plan de insumos calculado: ${p.plan_sugerido}` : "", p.planta_sugerida ? `Planta sugerida: ${p.planta_sugerida}${p.caudal_m3d ? " (~" + p.caudal_m3d + " m³/día)" : ""}` : "",
    p.viviendas ? `Viviendas: ${p.viviendas}` : "", p.etapa ? `Etapa del proyecto: ${p.etapa}` : "",
    `Estado comercial: ${p.estado}${p.enviado_en ? "; le enviamos correo el " + String(p.enviado_en).slice(0, 10) : ""}${p.respondio_en ? "; respondió" : p.enviado_en ? "; no ha respondido" : ""}`,
    p.nota ? `Historial de notas: ${String(p.nota).slice(0, 600)}` : "",
  ].filter(Boolean).join("\n");
  const prompt = `Eres el asistente comercial de Miguel, de Hidro Fresh (Chile). Hidro Fresh diseña, fabrica, instala y mantiene plantas de tratamiento de aguas servidas (PTAS, modelo modular HF 50 NGD hasta 50 m³/día) y de agua potable; vende bombas, sopladores, osmosis inversa, cloro en tabletas ($3.500 + IVA c/u; baldes de 5 y 20 kg) y bacterias ($35.000 + IVA el litro); hace regularizaciones ante SEREMI/SMA/SEIA, planos AutoCAD, memoria técnica y de cálculo.
Miguel va a LLAMAR a este prospecto. Prepárale una ficha corta y práctica para la llamada.
SECTOR DEL AGENTE QUE LO ENCONTRÓ: ${ag?.nombre ?? p.agente ?? ""} — ${ag?.sector ?? ""}

DATOS DEL PROSPECTO
${datos}

TEXTO DE SU SITIO WEB (puede venir vacío)
${web || "(sin sitio web)"}

RESULTADOS DE BÚSQUEDA
${res.map((r, i) => `[${i}] ${r.titulo} | ${r.link} | ${String(r.texto).slice(0, 400)}`).join("\n") || "(sin resultados)"}

REGLAS: usa SOLO lo que aparece arriba; no inventes cifras, nombres ni hechos (si no se sabe, escribe "confirmar en la llamada"). Español de Chile, trato de usted, frases cortas para leer mientras habla. No menciones sanciones ni multas en la apertura.
Responde SOLO JSON:
{"resumen":"qué hace la empresa, 1-2 frases","por_que":"por qué podría necesitar a Hidro Fresh, concreto","con_quien":"cargo por el que preguntar","apertura":"primera frase para abrir la llamada","preguntas":["","",""],"oferta":"qué ofrecerle concretamente (producto o servicio y número si hay)","objeciones":[{"dice":"Ya tenemos proveedor","respuesta":""},{"dice":"Mándeme la información por correo","respuesta":""},{"dice":"Ahora no tenemos presupuesto","respuesta":""}],"cierre":"siguiente paso concreto que pedir al final","alerta":"dato a verificar antes de llamar, o vacío"}`;
  const tx = await gemini(prompt, "redaccion");
  let ficha: any;
  try { ficha = JSON.parse(tx.replace(/^```json\s*|```$/g, "")); } catch { throw new Error("La IA no devolvió una ficha válida; intenta de nuevo"); }
  ficha.fuentes = res.slice(0, 3).map((r) => r.link).filter(Boolean);
  const ahora = new Date().toISOString();
  await sb.from("prospectos").update({ ficha_llamada: ficha, ficha_en: ahora }).eq("id", id);
  return { ok: true, ficha, ficha_en: ahora };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  T0.v = Date.now();
  const sb = svc();
  try {
    if (!(await autorizado(req, sb))) return json({ error: "Sesión no válida" }, 401);
    const body = await req.json().catch(() => ({}));

    if (body?.diagnostico) {
      await cargarClaves(sb);
      const out: any = { gemini: !!GEMINI, buscadores: {} };
      const { data: bl } = await sb.from("buscadores").select("*").order("orden");
      for (const b of bl ?? []) {
        if (b.tipo !== "sin_clave" && !clave(b.proveedor)) { out.buscadores[b.proveedor] = "sin clave"; continue; }
        if (body?.probar === false) { out.buscadores[b.proveedor] = "con clave"; continue; }
        try { const r = await PROV[b.proveedor]("planta tratamiento aguas servidas Chile", clave(b.proveedor)); out.buscadores[b.proveedor] = "OK " + r.length + " resultados"; await anotar(sb, b, r.length > 0); }
        catch (e) { out.buscadores[b.proveedor] = "ERROR " + String(e).slice(0, 200); await anotar(sb, b, false, 0, String(e), e instanceof Agotado ? (e as Agotado).horas : undefined); }
      }
      { try { const t = await gemini('Responde solo JSON {"ok":true}', "rapido"); out.gemini_ok = /true/.test(t); out.modelo = IA.usada || MOD.ok; } catch (e) { out.gemini_error = String(e).slice(0, 1400); } }
      return json(out);
    }

    if (body?.agente) {
      const { data: ag } = await sb.from("prospeccion_agentes").select("*").eq("slug", body.agente).maybeSingle();
      if (!ag) return json({ error: "Agente no existe" }, 404);
      return json(await correrAgente(sb, ag, body.zona));
    }

    if (body?.completar_web) {
      const { data: ps } = await sb.from("prospectos").select("*").not("web", "is", null).is("web_revisada_en", null).not("estado", "in", "(Cliente,Descartado)").order("puntaje", { ascending: false }).limit(25);
      let n = 0, mejorados = 0;
      for (const p of ps ?? []) {
        if (resta() < 25_000) break;
        const u = await completarDesdeWeb(p); n++;
        if (Object.keys(u).length > 1) mejorados++;
        if ((u.correo || u.telefono) && p.estado === "Sin contacto") u.estado = "Nuevo";
        await sb.from("prospectos").update(u).eq("id", p.id);
      }
      return json({ ok: true, revisados: n, mejorados, quedan: Math.max(0, (ps?.length ?? 0) - n) });
    }

    if (body?.ficha) return json(await fichaLlamada(sb, Number(body.ficha), !!body.forzar));
    if (body?.enriquecer) return json(await enriquecerUno(sb, Number(body.enriquecer), !!body.telefono_malo));

    if (body?.recalcular) {
      await cargarParametros(sb);
      const { data: ps } = await sb.from("prospectos").select("id,rama,tipo_instalacion,n_base,viviendas").in("rama", [1, 2]).limit(5000);
      let n = 0;
      for (const p of ps ?? []) {
        const r: any = { ...p };
        if (p.rama === 1) calcularRama1(r); else calcularRama2(r);
        const u: any = p.rama === 1 ? { caudal_m3d: r.caudal_m3d, cloro_kg_mes: r.cloro_kg_mes, bacterias_kg_mes: r.bacterias_kg_mes, plan_sugerido: r.plan_sugerido, consumo_estimado: r.consumo_estimado } : { caudal_m3d: r.caudal_m3d ?? null, planta_sugerida: r.planta_sugerida };
        const { error } = await sb.from("prospectos").update(u).eq("id", p.id); if (!error) n++;
      }
      return json({ ok: true, recalculados: n });
    }

    if (body?.apify_pedir) { // precarga: deja pedidas las zonas de mañana de cada agente con Maps
      await cargarClaves(sb); const out: any[] = [];
      const { data: ags } = await sb.from("prospeccion_agentes").select("*").eq("activo", true).in("slug", MAPS_AG);
      const dia = Math.floor(hoyChile().getTime() / 864e5);
      for (const ag of ags ?? []) { const zs: string[] = ag.zonas?.length ? ag.zonas : [""]; for (let k = 0; k < Number(body.apify_pedir) && k < zs.length; k++) { const z = zs[(((dia + 1) * 3 + k) % zs.length + zs.length) % zs.length]; await apifyPedir(sb, ag, z); out.push(ag.slug + ": " + z); } }
      return json({ ok: true, pedidas: out });
    }
    if (body?.cron) {
      try { await cargarClaves(sb); await apifyRecoger(sb); } catch (_) { /* sigue */ }
      const h = hoyChile(); const dow = h.getUTCDay(), hora = h.getUTCHours();
      const inicioDia = new Date(Date.UTC(h.getUTCFullYear(), h.getUTCMonth(), h.getUTCDate()) + 3 * 3600e3).toISOString();
      const { data: ags } = await sb.from("prospeccion_agentes").select("*").eq("activo", true).order("hora");
      // v7.8: hasta 3 vueltas al día por agente (separadas 3 h), cada una en otra zona
      const VUELTAS = 3, ESPACIO = 3 * 3600e3;
      const { data: ejs } = await sb.from("prospeccion_ejecuciones").select("agente").gte("inicio", inicioDia).limit(1000);
      const nHoy: Record<string, number> = {}; for (const e of ejs ?? []) nHoy[e.agente] = (nHoy[e.agente] ?? 0) + 1;
      const toca = (ags ?? []).filter((a: any) => a.dias.includes(dow) && hora >= a.hora && (nHoy[a.slug] ?? 0) < VUELTAS
          && (!a.ultima_ejecucion || a.ultima_ejecucion < inicioDia || Date.now() - new Date(a.ultima_ejecucion).getTime() >= ESPACIO))
        .sort((a: any, b: any) => (nHoy[a.slug] ?? 0) - (nHoy[b.slug] ?? 0) || a.hora - b.hora)[0];
      if (!toca) return json({ ok: true, nada: true });
      const dia = Math.floor(hoyChile().getTime() / 864e5);
      return json(await correrAgente(sb, toca, dia * VUELTAS + (nHoy[toca.slug] ?? 0)));
    }
    return json({ error: "Falta parámetro" }, 400);
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
