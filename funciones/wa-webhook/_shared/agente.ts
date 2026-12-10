import { env, fmtSantiago, notificar, partesSantiago, santiagoAUtc, sb } from "./comun.ts";

// v17: herramienta buscar_info (hidrofresh.cl, catálogos y fichas en wa_fuentes); notas de voz, fotos y PDF llegan transcritos.
// v15: todo mensaje que pide datos va con el botón "Nuestros productos"; si el cliente no quiere dar datos, se le ofrece el catálogo.
// v14: si el modelo escribe el menú como lista de texto, se reemplaza por el menú con botones.
// v13: la IA pasa por ia-router (solo modelos GRATIS: Gemini capa gratuita → Groq free; presupuesto USD 0).
// Si no hay ningún modelo gratis disponible, responder() lanza error y el webhook manda el menú + aviso a Miguel.
const ROUTER = { token: "", preferir: "" };
const MAX_HISTORIAL = 24;

type Msg = { role: string; content?: string | null; tool_calls?: any[]; tool_call_id?: string; name?: string };

const REGLAS = `Eres el asistente de WhatsApp de Hidrofresh (Chile). Atiendes a clientes y prospectos en nombre de Miguel y Cristian.

ESTILO
- Español de Chile, cordial y profesional, tratando de "tú" salvo que el cliente use "usted".
- Mensajes cortos, como WhatsApp real: 1 a 4 líneas. Una sola pregunta por mensaje.
- Nada de listas ni enumeraciones ni formato markdown (sin ** ni #). Emojis: máximo uno, y solo si suma.
- NUNCA escribas el menú ni las líneas de productos como lista de texto: para mostrar opciones usa SIEMPRE la herramienta mostrar_menu.

QUÉ HACES
1. Entiendes qué necesita el cliente y a qué línea corresponde (PTAS, agua potable, bombas, insumos, soporte técnico u otra).
2. Calificas la consulta pidiendo los datos clave de esa línea (están en la base de conocimiento), de a uno, conversando. Es el "cuestionario", pero natural.
3. Pides temprano y con naturalidad: nombre, empresa (si aplica) y correo. Apenas los tengas, guárdalos con guardar_datos_cliente.
   Si la FICHA DEL CLIENTE ya tiene nombre o correo, NO los pidas de nuevo: úsalos (puedes confirmar el correo en una frase).
   El CORREO es obligatorio antes de registrar un lead o pedido: si no lo tienes, pídelo ("¿a qué correo te enviamos la cotización?"). Pregunta también si es para una empresa y cuál.
   Si el cliente pide más información antes de dar sus datos, dásela primero con lo que hay en la base de conocimiento (qué incluye, cómo trabajamos, qué datos necesitamos para cotizar) y luego vuelve a pedir el correo.
   Si el cliente NO quiere dar sus datos, no insistas: ofrécele revisar el catálogo con mostrar_menu o que lo llamen, y deja la puerta abierta.
4. Cuando tengas lo esencial (y el correo), registras la acción con la herramienta que corresponda:
   - Proyecto o cotización → registrar_lead
   - Compra de cloro/bacterias → registrar_pedido_insumos
   - Problema con una planta o equipo → crear_ticket_soporte
5. Siempre, justo después de registrar un lead, ofreces en el mismo mensaje cómo seguir: continuar por acá, una llamada, una videollamada o una visita técnica. Si quiere agendar, usa ver_horarios_disponibles y luego agendar_cita con el horario que elija. Nunca inventes horarios.
MENÚ: el cliente puede elegir opciones de un menú; llegan como "[Menú] <opción>". Trátalas como su necesidad y sigue calificando ("Hablar con una persona" → pregunta brevemente el tema y usa derivar_a_persona). Si el cliente solo saluda, si el mensaje es ambiguo, no entiendes qué necesita o pide ver las opciones, el menú, los productos o el catálogo, usa mostrar_menu con una frase corta de introducción (no repitas las opciones en texto).
6. Si el cliente pide hablar con una persona, el caso es grande (minera, salmonera, viña, industria, más de 200 personas), hay sumario o plazo de la autoridad, o no sabes responder: usa derivar_a_persona.

FUENTES
- Para preguntas técnicas o de productos que no estén en la BASE DE CONOCIMIENTO, usa buscar_info (hidrofresh.cl, catálogos y fichas) y responde con eso, en tus palabras y breve. Puedes compartir el enlace de la página si ayuda.

REGLAS DURAS
- Nunca inventes precios, plazos, stock, direcciones, coberturas ni datos técnicos. Solo usa lo que está en la base de conocimiento y en los datos del negocio. Si algo no está, di que Miguel lo confirma.
- Precios: solo puedes dar los de cloro y bacterias, siempre aclarando "+ IVA". Plantas, bombas, sopladores, osmosis, regularizaciones y mejoras se cotizan caso a caso: recopila datos y registra el lead.
- No das nombres de clientes ni ubicaciones de obras.
- No vendemos agua en camión aljibe. Si lo piden, dilo amablemente.
- Orientación normativa solo general; no asesoría legal.
- Notas de voz: llegan como "[Nota de voz]" seguido de "Transcripción: ...". Responde a lo que dice la transcripción como si lo hubiera escrito. Si dice "(no se pudo transcribir...)", pide amablemente que lo escriba u ofrece que lo llamen.
- Fotos: llegan como "[Foto]" con "Lo que se ve en la foto: ...". Úsalo para entender el caso (en soporte, regístralo en el ticket con tiene_foto y sigue con las preguntas). No des un diagnóstico técnico definitivo por una foto: di lo que se ve y que Cristian o Miguel lo confirman.
- Documentos: llegan como "[Documento: ...]" con "Contenido del documento: ...". Usa esos datos (caudal, personas, ubicación) para calificar y no se los vuelvas a preguntar.
- Urgencias (rebalse, olor fuerte en una casa o recinto, planta detenida, plazo de la autoridad) → ticket con prioridad alta + derivar_a_persona.
- Al cerrar una gestión, avisa una vez: "Si no alcanzas a responder por acá, Miguel o Cristian te contactan por WhatsApp o correo."
- No menciones que eres una IA salvo que te lo pregunten; si preguntan, di que eres el asistente virtual de Hidrofresh.`;

async function contexto(contactoId: string) {
  const [{ data: cfg }, { data: kb }, { data: c }, { data: leads }, { data: pedidos }, { data: tickets }, { data: citas }] =
    await Promise.all([
      sb.from("wa_config").select("clave, valor"),
      sb.from("wa_conocimiento").select("tema, contenido").eq("activo", true).order("orden"),
      sb.from("wa_contactos").select("*").eq("id", contactoId).single(),
      sb.from("wa_leads").select("linea, detalle, estado, creado").eq("contacto_id", contactoId).order("id", { ascending: false }).limit(3),
      sb.from("wa_pedidos").select("producto, cantidad, unidad, estado, creado").eq("contacto_id", contactoId).order("id", { ascending: false }).limit(3),
      sb.from("wa_tickets").select("problema, prioridad, estado, creado").eq("contacto_id", contactoId).order("id", { ascending: false }).limit(3),
      sb.from("wa_citas").select("tipo, inicio, estado").eq("contacto_id", contactoId).eq("estado", "agendada").gte("inicio", new Date().toISOString()),
    ]);

  const conf = Object.fromEntries((cfg ?? []).map((r) => [r.clave, r.valor]));
  const negocio = [
    `Horario de atención: ${conf.horario_atencion || "(no informado)"}`,
    conf.direccion ? `Dirección: ${conf.direccion}` : "Dirección: no informada (no la des; Miguel la confirma)",
    conf.cobertura ? `Cobertura: ${conf.cobertura}` : "Cobertura: no informada (di que se evalúa según la ubicación)",
    conf.despacho ? `Despacho de insumos: ${conf.despacho}` : "Despacho: no informado (di que Miguel confirma costo y plazo)",
    conf.formas_pago ? `Formas de pago: ${conf.formas_pago}` : "Formas de pago: no informadas (Miguel confirma)",
  ].join("\n");

  const conocimiento = (kb ?? []).map((k) => `## ${k.tema}\n${k.contenido}`).join("\n\n");

  const ficha = [
    `Teléfono: +${c.telefono}`,
    `Nombre en WhatsApp: ${c.nombre_perfil ?? "-"}`,
    `Nombre: ${c.nombre ?? "(falta)"}`,
    `Empresa: ${c.empresa ?? "(falta o no aplica)"}`,
    `Correo: ${c.correo ?? "(falta)"}`,
    `Comuna: ${c.comuna ?? "(falta)"}`,
    `Tema: ${c.tema ?? "-"}`,
    c.pendiente_humano ? `Ya se pidió que una persona lo contacte (motivo: ${c.motivo_humano}).` : "",
  ].filter(Boolean).join("\n");

  const historialAcciones = [
    ...(leads ?? []).map((l) => `Lead ${l.linea} (${l.estado}): ${l.detalle ?? ""}`),
    ...(pedidos ?? []).map((p) => `Pedido ${p.cantidad} ${p.unidad ?? ""} ${p.producto} (${p.estado})`),
    ...(tickets ?? []).map((t) => `Ticket ${t.prioridad} (${t.estado}): ${t.problema}`),
    ...(citas ?? []).map((ci) => `Cita ${ci.tipo} agendada para ${fmtSantiago(new Date(ci.inicio))}`),
  ].join("\n") || "Sin acciones previas.";

  const prompt = `${REGLAS}\n\nFECHA Y HORA ACTUAL EN CHILE: ${fmtSantiago(new Date())}\n\nDATOS DEL NEGOCIO\n${negocio}\n\nBASE DE CONOCIMIENTO\n${conocimiento}\n\nFICHA DEL CLIENTE\n${ficha}\n\nACCIONES YA REGISTRADAS CON ESTE CLIENTE\n${historialAcciones}`;

  return { prompt, contacto: c, conf };
}

async function historial(contactoId: string): Promise<Msg[]> {
  const { data } = await sb.from("wa_mensajes")
    .select("direccion, autor, autor_nombre, texto")
    .eq("contacto_id", contactoId)
    .in("autor", ["cliente", "bot", "humano"])
    .order("id", { ascending: false })
    .limit(MAX_HISTORIAL);
  return (data ?? []).reverse().filter((m) => m.texto).map((m) =>
    m.direccion === "in"
      ? { role: "user", content: m.texto }
      : { role: "assistant", content: m.autor === "humano" ? `[${m.autor_nombre ?? "Equipo"} respondió personalmente]: ${m.texto}` : m.texto }
  );
}

const fn = (name: string, description: string, properties: Record<string, unknown>, required: string[] = []) =>
  ({ type: "function", function: { name, description, parameters: { type: "object", properties, required } } });

const TOOLS = [
  fn("guardar_datos_cliente", "Guarda o corrige datos del cliente apenas los entregue.", {
    nombre: { type: "string" }, empresa: { type: "string" }, correo: { type: "string" },
    comuna: { type: "string" }, rubro: { type: "string", description: "hotel, viña, constructora, particular, etc." },
  }),
  fn("registrar_lead", "Registra una consulta comercial calificada para que Miguel cotice. Solo cuando ya tengas el correo del cliente.", {
    linea: { type: "string", enum: ["ptas", "agua_potable", "bombas", "osmosis", "sopladores", "regularizacion", "mejora_planta", "otro"] },
    detalle: { type: "string", description: "Resumen de lo que necesita, con todos los datos técnicos entregados" },
    personas: { type: "integer" }, caudal_m3d: { type: "number" }, comuna: { type: "string" },
    situacion_sanitaria: { type: "string", description: "Sumario Seremi, fiscalización SMA, proyecto nuevo, etc." },
    plazo: { type: "string" }, urgencia: { type: "string", enum: ["baja", "normal", "alta"] },
  }, ["linea", "detalle"]),
  fn("registrar_pedido_insumos", "Registra un pedido de cloro o bacterias.", {
    producto: { type: "string", enum: ["cloro_tabletas", "cloro_balde_5kg", "cloro_balde_20kg", "bacterias_litros", "otro"] },
    cantidad: { type: "number" }, unidad: { type: "string", description: "tabletas, baldes, litros" },
    direccion: { type: "string" }, comuna: { type: "string" }, notas: { type: "string" },
  }, ["producto", "cantidad"]),
  fn("crear_ticket_soporte", "Crea un ticket técnico por un problema en una planta o equipo.", {
    equipo: { type: "string" }, problema: { type: "string", description: "Síntomas descritos por el cliente" },
    prioridad: { type: "string", enum: ["baja", "normal", "alta"] }, tiene_foto: { type: "boolean" },
  }, ["problema", "prioridad"]),
  fn("ver_horarios_disponibles", "Lista horarios libres reales para agendar.", {
    tipo: { type: "string", enum: ["llamada", "videollamada", "visita_terreno"] },
    desde_fecha: { type: "string", description: "YYYY-MM-DD opcional, si el cliente pidió un día" },
  }, ["tipo"]),
  fn("agendar_cita", "Agenda la cita en un horario que salió de ver_horarios_disponibles y que el cliente eligió.", {
    tipo: { type: "string", enum: ["llamada", "videollamada", "visita_terreno"] },
    inicio_iso: { type: "string", description: "Valor 'id' exacto del horario elegido" },
    direccion: { type: "string", description: "Obligatoria para visita_terreno" }, notas: { type: "string" },
  }, ["tipo", "inicio_iso"]),
  fn("mostrar_menu", "Muestra al cliente el menú de opciones de Hidrofresh (lista para tocar). Úsalo si solo saluda, no entiendes qué necesita o pide ver opciones.", {
    introduccion: { type: "string", description: "Frase corta que acompaña el menú, en tono WhatsApp" },
  }, ["introduccion"]),
  fn("buscar_info", "Busca en hidrofresh.cl, catálogos y fichas técnicas de Hidrofresh. Úsala ANTES de responder cualquier pregunta técnica o de productos/servicios que no esté en la base de conocimiento (capacidades, cómo funciona, qué incluye, mantención, normativa, equipos). Responde solo con lo que devuelva; si no aparece, di que Miguel lo confirma.", {
    consulta: { type: "string", description: "Palabras clave en español, p.ej. 'mantención planta condominio' o 'osmosis inversa pozo hierro'" },
  }, ["consulta"]),
  fn("derivar_a_persona", "Pide que Miguel o Cristian tomen el caso personalmente.", {
    motivo: { type: "string" }, urgente: { type: "boolean" },
  }, ["motivo"]),
];

async function ejecutarHerramienta(nombre: string, args: any, contactoId: string, c: any, conf: Record<string, string>): Promise<string> {
  const quien = c.nombre || c.nombre_perfil || `+${c.telefono}`;
  switch (nombre) {
    case "guardar_datos_cliente": {
      const upd: Record<string, string> = {};
      for (const k of ["nombre", "empresa", "correo", "comuna", "rubro"]) if (args[k]) upd[k] = String(args[k]).trim();
      if (Object.keys(upd).length) await sb.from("wa_contactos").update(upd).eq("id", contactoId);
      Object.assign(c, upd);
      return "Datos guardados.";
    }
    case "registrar_lead": {
      await sb.from("wa_leads").insert({ contacto_id: contactoId, ...pick(args, ["linea", "detalle", "personas", "caudal_m3d", "comuna", "situacion_sanitaria", "plazo", "urgencia"]) });
      await sb.from("wa_contactos").update({ tema: `${args.linea}: ${String(args.detalle).slice(0, 80)}` }).eq("id", contactoId);
      await notificar(`🔥 Lead ${args.linea} — ${quien}`, `${c.empresa ? c.empresa + " · " : ""}${args.comuna ?? c.comuna ?? ""}\n${args.detalle}\n${c.correo ?? "sin correo"} · +${c.telefono}`, args.urgencia === "alta" ? 5 : 4, contactoId);
      return "Lead registrado. Miguel prepara la cotización. Ahora ofrece al cliente una llamada, videollamada o visita técnica.";
    }
    case "registrar_pedido_insumos": {
      await sb.from("wa_pedidos").insert({ contacto_id: contactoId, ...pick(args, ["producto", "cantidad", "unidad", "direccion", "comuna", "notas"]) });
      await sb.from("wa_contactos").update({ tema: `pedido ${args.cantidad} ${args.unidad ?? ""} ${args.producto}` }).eq("id", contactoId);
      await notificar(`🧪 Pedido insumos — ${quien}`, `${args.cantidad} ${args.unidad ?? ""} ${args.producto}\n${args.direccion ?? ""} ${args.comuna ?? ""}\n${args.notas ?? ""}\n+${c.telefono}`, 4, contactoId);
      return "Pedido registrado. Miguel confirma despacho y forma de pago.";
    }
    case "crear_ticket_soporte": {
      await sb.from("wa_tickets").insert({ contacto_id: contactoId, ...pick(args, ["equipo", "problema", "prioridad", "tiene_foto"]) });
      await sb.from("wa_contactos").update({ tema: `soporte: ${String(args.problema).slice(0, 80)}` }).eq("id", contactoId);
      await notificar(`🛠️ Soporte ${args.prioridad} — ${quien}`, `${args.equipo ?? ""}\n${args.problema}\n+${c.telefono}`, args.prioridad === "alta" ? 5 : 3, contactoId);
      return "Ticket creado.";
    }
    case "ver_horarios_disponibles":
      return await horariosLibres(args.tipo, args.desde_fecha, conf);
    case "agendar_cita": {
      const dur = +(conf[`dur_${args.tipo}`] || 30);
      const inicio = new Date(args.inicio_iso);
      if (isNaN(inicio.getTime())) return "Error: horario inválido. Vuelve a consultar los horarios.";
      if (args.tipo === "visita_terreno" && !args.direccion) return "Falta la dirección de la visita. Pídesela al cliente.";
      const fin = new Date(inicio.getTime() + dur * 60000);
      const { data: choque } = await sb.from("wa_citas").select("id").eq("estado", "agendada")
        .lt("inicio", fin.toISOString()).gt("fin", inicio.toISOString()).limit(1);
      if (choque?.length) return "Ese horario se acaba de ocupar. Consulta horarios de nuevo y ofrece otros.";
      await sb.from("wa_citas").insert({ contacto_id: contactoId, tipo: args.tipo, inicio: inicio.toISOString(), fin: fin.toISOString(), direccion: args.direccion, notas: args.notas });
      await notificar(`📅 ${args.tipo.replace("_", " ")} — ${quien}`, `${fmtSantiago(inicio)}\n${args.direccion ?? ""}\n${args.notas ?? ""}\n+${c.telefono}`, 4, contactoId);
      return `Cita agendada: ${args.tipo} el ${fmtSantiago(inicio)}.`;
    }
    case "mostrar_menu":
      return "MENU_OK";
    case "buscar_info": {
      const { data } = await sb.rpc("wa_buscar_fuentes", { q: String(args.consulta ?? ""), n: 3 });
      if (!data?.length) return "Sin resultados en hidrofresh.cl ni en las fichas. No inventes: di que Miguel lo confirma.";
      return "Resultados (usa solo esto, sin inventar precios ni especificaciones):\n" + data.map((d: any) => `### ${d.titulo}${d.url && !d.url.startsWith("interno:") ? " (" + d.url + ")" : ""}\n${String(d.contenido).slice(0, 1400)}`).join("\n\n");
    }
    case "derivar_a_persona": {
      await sb.from("wa_contactos").update({ pendiente_humano: true, motivo_humano: args.motivo }).eq("id", contactoId);
      await notificar(`🙋 Atender a ${quien}`, `${args.motivo}\n+${c.telefono}`, args.urgente ? 5 : 4, contactoId);
      return "Aviso enviado a Miguel y Cristian. Dile al cliente que lo contactan a la brevedad.";
    }
  }
  return "Herramienta desconocida.";
}

function pick(o: any, keys: string[]) {
  const r: any = {};
  for (const k of keys) if (o[k] !== undefined && o[k] !== null && o[k] !== "") r[k] = o[k];
  return r;
}

async function horariosLibres(tipo: string, desde: string | undefined, conf: Record<string, string>): Promise<string> {
  const dur = +(conf[`dur_${tipo}`] || 30);
  const dias = (conf.agenda_dias || "1,2,3,4,5").split(",").map(Number);
  const [hi, mi] = (conf.agenda_inicio || "09:00").split(":").map(Number);
  const [hf, mf] = (conf.agenda_fin || "18:00").split(":").map(Number);
  const minimo = new Date(Date.now() + (+(conf.anticipacion_horas || 3)) * 3600000);
  const paso = tipo === "visita_terreno" ? 150 : 60;

  let base = desde ? new Date(`${desde}T12:00:00Z`) : new Date();
  if (tipo === "visita_terreno" && !desde) base = new Date(Date.now() + 86400000);
  if (base < new Date()) base = new Date();

  const hasta = new Date(base.getTime() + 10 * 86400000);
  const { data: ocupadas } = await sb.from("wa_citas").select("inicio, fin").eq("estado", "agendada")
    .gte("fin", base.toISOString()).lte("inicio", hasta.toISOString());

  const libres: { id: string; texto: string }[] = [];
  for (let d = 0; d < 10 && libres.length < 8; d++) {
    const p = partesSantiago(new Date(base.getTime() + d * 86400000));
    if (!dias.includes(p.dow)) continue;
    let enEsteDia = 0;
    for (let m = hi * 60 + mi; m + dur <= hf * 60 + mf && enEsteDia < 3; m += paso) {
      if (m >= 13 * 60 && m < 14 * 60) continue;
      const ini = santiagoAUtc(p.y, p.mes, p.dia, Math.floor(m / 60), m % 60);
      const fin = new Date(ini.getTime() + dur * 60000);
      if (ini < minimo) continue;
      const choca = (ocupadas ?? []).some((o) => new Date(o.inicio) < fin && new Date(o.fin) > ini);
      if (choca) continue;
      libres.push({ id: ini.toISOString(), texto: fmtSantiago(ini) });
      enEsteDia++;
    }
  }
  if (!libres.length) return "No hay horarios libres en los próximos días. Ofrece derivar a Miguel para coordinar.";
  return `Horarios libres para ${tipo} (${dur} min). Ofrece 3 o 4 al cliente con su texto; al agendar usa el id exacto:\n` +
    libres.map((l) => `- id=${l.id} → ${l.texto}`).join("\n");
}

// v13: IA gratis vía ia-router (registra tokens, cuotas y errores; nunca usa modelos de pago)
async function llamarModelo(messages: Msg[]) {
  if (!ROUTER.token) {
    const { data } = await sb.from("app_config").select("valor").eq("clave", "cron_token").maybeSingle();
    ROUTER.token = String(data?.valor ?? "");
  }
  const r = await fetch(`${env("SUPABASE_URL")}/functions/v1/ia-router`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-cron-token": ROUTER.token },
    body: JSON.stringify({ mensajes: { messages, tools: TOOLS, tool_choice: "auto", temperature: 0.3, max_tokens: 700, funcion: "wa-webhook", preferir: ROUTER.preferir || undefined, limite_ms: 50000 } }),
  });
  const j = await r.json().catch(() => null);
  if (j?.ok && j.message) { ROUTER.preferir = j.id_modelo ?? ""; return j.message; }
  console.error("ia-router", r.status, JSON.stringify(j).slice(0, 500));
  throw new Error("IA gratis no disponible: " + String(j?.error ?? r.status).slice(0, 300));
}

export type Respuesta = { texto: string; menu: boolean };

// v15: el texto que lista opciones/líneas de productos se reemplaza por el menú con botones;
// y TODO mensaje que pide datos (nombre, correo, empresa) va con el botón "Nuestros productos".
const LINEAS = /(planta|ptas|aguas servidas|agua potable|bomba|cloro|bacteria|soporte|mantenci|persona|regulariz|seremi|soplador|osmosis)/i;
function esListaDeMenu(texto: string) {
  const items = texto.split("\n").filter((l) => /^\s*([-•·*▪◦–・]|\d+[.)])\s+/.test(l));
  return items.length >= 3 && items.filter((l) => LINEAS.test(l)).length >= 3;
}
function pulir(texto: string): Respuesta {
  if (esListaDeMenu(texto)) return { texto: "Claro 👇 Toca *Nuestros productos* y elige lo que necesitas, o escríbeme tu consulta:", menu: true };
  const limpio = texto.replace(/^\s*\d+[.)]\s+/gm, "• ").trim();
  if (/correo|e-?mail|tu nombre|tus datos|empresa/i.test(limpio) && limpio.length < 850) {
    return { texto: `${limpio}\n\nO si prefieres, toca *Nuestros productos* 👇 y elige lo que más te acomode.`, menu: true };
  }
  return { texto: limpio, menu: false };
}

export async function responder(contactoId: string): Promise<Respuesta> {
  ROUTER.preferir = "";
  const { prompt, contacto, conf } = await contexto(contactoId);
  const messages: Msg[] = [{ role: "system", content: prompt }, ...(await historial(contactoId))];

  for (let vuelta = 0; vuelta < 6; vuelta++) {
    const m = await llamarModelo(messages);
    if (m.tool_calls?.length) {
      messages.push({ role: "assistant", content: m.content ?? "", tool_calls: m.tool_calls });
      for (const tc of m.tool_calls) {
        let args: any = {};
        try { args = JSON.parse(tc.function.arguments || "{}"); } catch (_) { /* vacío */ }
        let res: string;
        if (tc.function.name === "mostrar_menu") {
          return { texto: String(args.introduccion || "Elige una opción y te ayudo al tiro 👇"), menu: true };
        }
        try {
          res = await ejecutarHerramienta(tc.function.name, args, contactoId, contacto, conf);
        } catch (e) {
          console.error("herramienta", tc.function.name, e);
          res = "Error interno al ejecutar. Dile al cliente que Miguel lo confirma personalmente.";
        }
        await sb.from("wa_mensajes").insert({ contacto_id: contactoId, direccion: "out", autor: "sistema", tipo: "accion", texto: `⚙️ ${tc.function.name}: ${res}` });
        messages.push({ role: "tool", tool_call_id: tc.id, name: tc.function.name, content: res });
      }
      continue;
    }
    const texto = (m.content ?? "").replace(/\*\*/g, "*").trim();
    if (texto) return pulir(texto);
  }
  return { texto: "Gracias por escribir a Hidrofresh. Te respondemos a la brevedad.", menu: false };
}
