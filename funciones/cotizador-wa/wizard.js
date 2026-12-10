// deno-lint-ignore-file
// Asistente paso a paso del cotizador por WhatsApp ("master"). Lógica pura: recibe la sesión y el texto, devuelve la sesión nueva y la respuesta.
const numW = (s) => +String(s).replace(/[^\d]/g, "") || 0;
const fmtW = (n) => "$ " + Math.round(Number(n) || 0).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
const noW = (t) => /^\s*(no|0|nada|ninguno|ninguna|sin|-|omitir|saltar)\s*\.?\s*$/i.test(t);
const siW = (t) => /^\s*(s[ií]|si|ok|dale|listo|genera|generar|confirmo|ya)\b/i.test(t);
const sinTilde = (s) => String(s).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();

function textoModelos(modelos) {
  return modelos.map((m, i) => `${i + 1}. ${m.modelo} · ${m.personas} personas · ${Math.round(+m.capacidad_lpd).toLocaleString("es-CL")} L/día`).join("\n");
}
function textoCatalogo(cat) {
  return cat.map((c, i) => `${i + 1}. ${c.nombre}${+c.precio ? " (sugerido " + fmtW(c.precio) + ")" : ""}`).join("\n");
}
function resumen(d) {
  const mod = d.modulos || 1, ad = d.adicionales || [];
  const neto = (d.valor_planta || 0) * mod + (d.flete || 0) + (d.asesoria || 0) + ad.filter((a) => !a.opcional).reduce((s, a) => s + a.precio * a.cant, 0);
  return `Revisa la cotización:\n\n` +
    `Cliente: ${d.cliente}\nLugar: ${d.lugar}\nPlanta: ${mod > 1 ? mod + " × " : ""}${d.modelo}${d.personas ? " · cliente " + d.personas + " personas" : ""}\n` +
    `Valor planta: ${fmtW(d.valor_planta)}${mod > 1 ? " por módulo" : ""}\nFlete: ${d.flete ? fmtW(d.flete) : "se informa aparte"}\nAsesoría: ${d.asesoria ? fmtW(d.asesoria) : "se cotiza aparte"}\n` +
    (ad.length ? "Adicionales:\n" + ad.map((a) => `• ${a.nombre} ${fmtW(a.precio)}${a.opcional ? " (opcional)" : ""}`).join("\n") + "\n" : "") +
    `Plazo: ${d.plazo || 10} días hábiles\n${d.correo ? "Correo: " + d.correo + "\n" : ""}\n` +
    `Total: ${fmtW(neto)} + IVA = *${fmtW(Math.round(neto * 1.19))}*\n\n¿La genero? Responde *sí*, o *cancelar*.`;
}

// pasos: cliente → lugar → modelo → modulos → personas → valor → flete → asesoria → adicionales → plazo → contacto → confirmar
function wizPaso(ses, texto, ctx) {
  const t = String(texto || "").trim(), d = ses ? ses.datos || {} : {};
  const nombre = ctx.nombre || "";
  if (/^\s*master\b/i.test(t) || !ses) {
    return { ses: { paso: "cliente", datos: {} }, resp: `¡Hola ${nombre}! 👋 Bienvenido al sistema de cotización de Hidrofresh.\nTe pido los datos de a uno y te devuelvo la cotización en PDF, igual que la de la página. Escribe *cancelar* cuando quieras salir.\n\n1️⃣ ¿Nombre del cliente?` };
  }
  if (/^\s*(cancelar|salir|terminar)\b/i.test(t)) return { ses: null, resp: "Listo, cancelé la cotización. Escribe *master* para empezar otra." };
  switch (ses.paso) {
    case "cliente":
      if (t.length < 2) return { ses, resp: "¿Cuál es el nombre del cliente?" };
      d.cliente = t; ses.paso = "lugar"; return { ses, resp: "2️⃣ ¿Lugar de instalación? (comuna o ciudad)" };
    case "lugar":
      if (t.length < 2) return { ses, resp: "¿En qué lugar se instala la planta?" };
      d.lugar = t; ses.paso = "modelo"; return { ses, resp: "3️⃣ ¿Qué modelo? Responde con el número:\n\n" + textoModelos(ctx.modelos) };
    case "modelo": {
      const n = numW(t), byN = /^\s*\d{1,2}\s*$/.test(t) ? ctx.modelos[n - 1] : null;
      const norm = (s) => sinTilde(s).replace(/ngd/g, "").replace(/\s+/g, "").replace(/\./g, ",");
      const m = byN || ctx.modelos.find((x) => norm(x.modelo) === norm(t));
      if (!m) return { ses, resp: "No encontré ese modelo. Responde con el número de la lista:\n\n" + textoModelos(ctx.modelos) };
      d.modelo = m.modelo; d.capacidad_lpd = +m.capacidad_lpd; d.personas_modelo = m.personas; if (m.descripcion) d.descripcion = m.descripcion;
      ses.paso = "modulos"; return { ses, resp: `Elegiste ${m.modelo}.\n\n4️⃣ ¿Cuántos módulos? (1 a 4; para una planta normal responde 1)` };
    }
    case "modulos": {
      const n = noW(t) ? 1 : numW(t);
      if (n < 1 || n > 4) return { ses, resp: "Responde un número de 1 a 4." };
      d.modulos = n; ses.paso = "personas"; return { ses, resp: "5️⃣ ¿Cuántas personas tiene el cliente? (o *no* si no lo sabes)" };
    }
    case "personas": {
      if (!noW(t)) {
        const p = numW(t); if (!p) return { ses, resp: "Escribe el número de personas, o *no*." };
        const cap = (d.personas_modelo || 0) * (d.modulos || 1);
        if (cap && p > cap) return { ses, resp: `Ojo: ${p} personas es más de lo que atiende ${d.modulos > 1 ? d.modulos + " × " : ""}${d.modelo} (hasta ${cap}). Escribe *master* para partir de nuevo con un modelo más grande, o responde otro número de personas.` };
        d.personas = p;
      }
      ses.paso = "valor"; return { ses, resp: `6️⃣ ¿Valor neto de la planta${(d.modulos || 1) > 1 ? " por módulo" : ""}? (ej: 3.100.000)` };
    }
    case "valor": {
      const v = numW(t); if (v < 1000) return { ses, resp: "Escribe el valor neto, por ejemplo 3.100.000" };
      d.valor_planta = v; ses.paso = "flete"; return { ses, resp: "7️⃣ ¿Flete? (valor neto, o *0* si se informa aparte)" };
    }
    case "flete": d.flete = noW(t) ? 0 : numW(t); ses.paso = "asesoria"; return { ses, resp: "8️⃣ ¿Asesoría de instalación? (valor neto, o *0* si va aparte)" };
    case "asesoria":
      d.asesoria = noW(t) ? 0 : numW(t); ses.paso = "adicionales"; d.adicionales = d.adicionales || [];
      return { ses, resp: "9️⃣ ¿Adicionales? Escribe el número y el precio, uno por mensaje o separados por coma. Agrega *opcional* si va aparte del total.\nEj: *1 1.500.000* o *2 opcional 450.000*\nResponde *no* para seguir.\n\n" + textoCatalogo(ctx.catalogo) };
    case "adicionales": {
      if (noW(t) || /^\s*(listo|seguir|siguiente|fin)\b/i.test(t)) { ses.paso = "plazo"; return { ses, resp: "🔟 ¿Plazo de entrega en días hábiles? (responde *ok* para 10 días)" }; }
      const agregados = [];
      for (const parte of t.split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean)) {
        const m = parte.match(/^(\d{1,2})\s+(.*)$/);
        const c = m ? ctx.catalogo[+m[1] - 1] : null;
        const resto = m ? m[2] : parte, opcional = /opcional/i.test(resto);
        const precio = numW(resto.replace(/opcional/i, ""));
        const nombreAd = c ? c.nombre : resto.replace(/opcional/i, "").replace(/\$?\s*\d[\d.]*\s*$/, "").trim();
        if (!nombreAd) continue;
        d.adicionales.push({ nombre: nombreAd, descripcion: c ? c.descripcion || "" : "", cant: 1, precio: precio || (c ? +c.precio || 0 : 0), opcional });
        agregados.push(`${nombreAd} ${precio || (c && +c.precio) ? fmtW(precio || c.precio) : "(a convenir)"}${opcional ? " opcional" : ""}`);
      }
      if (!agregados.length) return { ses, resp: "No entendí. Escribe por ejemplo *1 1.500.000*, o *no* para seguir." };
      return { ses, resp: `Agregado: ${agregados.join(", ")}.\n¿Otro adicional? Escribe el número y precio, o *no* para seguir.` };
    }
    case "plazo": d.plazo = noW(t) || siW(t) ? 10 : (numW(t) || 10); ses.paso = "contacto";
      return { ses, resp: "1️⃣1️⃣ ¿Correo o teléfono del cliente? (opcional, responde *no* para saltar)" };
    case "contacto":
      if (!noW(t)) { const c = t.match(/[\w.+-]+@[\w-]+\.[\w.]+/); if (c) d.correo = c[0]; const tel = t.replace(c ? c[0] : "", "").match(/\+?\d[\d\s]{7,}/); if (tel) d.telefono = tel[0].trim(); }
      ses.paso = "confirmar"; return { ses, resp: resumen(d) };
    case "confirmar":
      if (siW(t)) return { ses: null, resp: "", generar: d };
      return { ses, resp: "Responde *sí* para generar la cotización o *cancelar* para salir." };
  }
  return { ses: null, resp: "Escribe *master* para empezar una cotización." };
}
export { wizPaso };
