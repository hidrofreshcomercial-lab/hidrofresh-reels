// deno-lint-ignore-file
// Copia del generador de PDF del cotizador web (mercadopublico/cotizador).
function hfFmt(n) { return "$ " + Math.round(Number(n) || 0).toString().replace(/\B(?=(\d{3})+(?!\d))/g, "."); }
function hfNum(n) { return Math.round(Number(n) || 0).toString().replace(/\B(?=(\d{3})+(?!\d))/g, "."); }
function hfNumero(n, f) { if (!n) return "----"; var d = f ? new Date(f) : new Date(); return n + "-" + String(d.getFullYear()).slice(2); }
function hfFecha(d) {
  var m = ["enero","febrero","marzo","abril","mayo","junio","julio","agosto","septiembre","octubre","noviembre","diciembre"];
  return d.getDate() + " de " + m[d.getMonth()] + " de " + d.getFullYear();
}
function hfCalc(q) {
  var mod = Math.max(1, +q.modulos || 1), cap = +q.capacidad_lpd || 0, pm = +q.personas_modelo || 0, personas = +q.personas || 0;
  var capTot = cap * mod, pmTot = pm * mod;
  var desc = q.descripcion || ("Capacidad " + hfNum(cap) + " L/día" + (pm ? " · hasta " + pm + " personas" : "") +
    " · lodos activados con aireación extendida. Incluye clorador, declorador, soplador y tablero de comando.");
  if (mod > 1) desc = mod + " módulos en paralelo · capacidad total " + hfNum(capTot) + " L/día" + (pmTot ? " · hasta " + pmTot + " personas" : "") + ". Cada módulo: " + desc;
  var lineas = [{ t: "Planta de Tratamiento de Aguas Servidas Hidrofresh " + (q.modelo || ""), d: desc, c: mod, u: +q.valor_planta || 0 }];
  var opcionales = [];
  (q.adicionales || []).forEach(function (a) {
    var l = { t: a.nombre || "", d: a.descripcion || "", c: +a.cant || 1, u: +a.precio || 0 };
    if (a.opcional) opcionales.push(l); else lineas.push(l);
  });
  if (+q.flete) lineas.push({ t: "Flete a " + (q.lugar || "destino"), d: "Traslado de la planta hasta el lugar de instalación.", c: 1, u: +q.flete });
  if (+q.asesoria) lineas.push({ t: "Asesoría de instalación", d: "Supervisión técnica en terreno para la instalación y puesta en marcha de la planta.", c: 1, u: +q.asesoria });
  var neto = lineas.reduce(function (s, l) { return s + l.c * l.u; }, 0), iva = Math.round(neto * 0.19);
  return { mod: mod, cap: cap, capTot: capTot, pm: pm, pmTot: pmTot, personas: personas, lineas: lineas, opcionales: opcionales, neto: neto, iva: iva, total: neto + iva };
}
function hfNumRev(q) { return hfNumero(q.numero, q.fecha) + (+q.revision ? " · Rev. " + q.revision : ""); }

function hfBuildPDF(jsPDF, q, assets) {
  var NAVY = [31, 56, 100], GREEN = [46, 139, 87], LIGHT = [234, 242, 248], LGREEN = [232, 245, 238], GREY = [102, 102, 102];
  var doc = new jsPDF({ unit: "mm", format: "a4" });
  var W = 210, H = 297, M = 14, CW = W - 2 * M, y = M;
  var font = "helvetica";
  function col(c) { doc.setTextColor(c[0], c[1], c[2]); }
  function fill(c) { doc.setFillColor(c[0], c[1], c[2]); }
  function txt(s, x, yy, o) { doc.text(Array.isArray(s) ? s : String(s), x, yy, o || {}); }
  function set(size, style, c) { doc.setFont(font, style || "normal"); doc.setFontSize(size); col(c || [0, 0, 0]); }
  function need(h) { if (y + h > H - 34) { doc.addPage(); y = M; } }
  function wrap(s, w) { return doc.splitTextToSize(String(s), w); }
  function para(s, size, style, c, x, w, lh) {
    set(size, style, c); var lines = wrap(s, w || CW); lh = lh || size * 0.43;
    need(lines.length * lh); txt(lines, x || M, y + size * 0.35, { lineHeightFactor: 1.25 }); y += lines.length * lh + 1;
  }
  function bullet(s, size) {
    size = size || 9; set(size, "normal"); var lines = wrap(s, CW - 6), lh = size * 0.43;
    need(lines.length * lh + 1); fill(GREEN); doc.circle(M + 2, y + 1.6, 0.8, "F");
    txt(lines, M + 5, y + size * 0.35, { lineHeightFactor: 1.25 }); y += lines.length * lh + 1.2;
  }
  function section(t) {
    need(14); y += 3; fill(NAVY); doc.rect(M, y, CW, 6.5, "F");
    set(9.5, "bold", [255, 255, 255]); txt(t, M + 2.5, y + 4.5); y += 9;
  }
  function footer() {
    var fy = H - 14 - 17;
    fill(NAVY); doc.rect(M, fy, CW, 17, "F");
    set(10, "bold", [255, 255, 255]); txt("Miguel Fuenzalida · Hidrofresh", W / 2, fy + 5.5, { align: "center" });
    set(8.5, "normal", [255, 255, 255]); txt("+56 9 7850 8983  ·  mfuenzalida@hidrofresh.cl  ·  hidrofresh.cl", W / 2, fy + 10.3, { align: "center" });
    set(8, "normal", [217, 226, 243]); txt("Av. Tabancura 1091, Of. 320, Vitacura, Santiago", W / 2, fy + 14.6, { align: "center" });
  }

  var C = hfCalc(q), neto = C.neto;
  var iva = C.iva, total = C.total;
  var personas = C.personas, cap = C.capTot;
  var nombre = (q.cliente || "").trim(), primer = nombre.split(/\s+/)[0] || "";

  var photoW = 40, photoH = 30;
  if (assets.logo) doc.addImage(assets.logo, "JPEG", M, y, 44, 27.2);
  else { set(26, "bold", NAVY); txt("HIDRO", M, y + 11); set(15, "bold", [143, 174, 196]); txt("FRESH", M + 19, y + 18); set(8, "bolditalic", NAVY); txt("Vivir Mejor con Agua más Pura", M, y + 24); }
  if (assets.foto) {
    var px = W - M - photoW;
    doc.addImage(assets.foto, "JPEG", px, y, photoW, photoH);
    doc.setDrawColor(255, 255, 255); doc.setLineWidth(0.8); doc.rect(px, y, photoW, photoH);
    set(6.5, "italic", GREY); txt("Planta Hidrofresh (imagen referencial)", px + photoW / 2, y + photoH + 3, { align: "center" });
  }
  var rx = assets.foto ? W - M - photoW - 4 : W - M;
  set(20, "bold", GREEN); txt("COTIZACIÓN", rx, y + 8, { align: "right" });
  set(11, "bold", NAVY); txt("N° " + hfNumRev(q), rx, y + 14, { align: "right" });
  set(10, "bold", NAVY); txt("Planta " + (C.mod > 1 ? C.mod + " × " : "") + (q.modelo || ""), rx, y + 19.5, { align: "right" });
  set(8.5, "normal", GREY); txt((q.ciudad_emision || "Santiago") + ", " + hfFecha(q.fecha ? new Date(q.fecha) : new Date()), rx, y + 24.5, { align: "right" });
  y += Math.max(photoH + 7, 29);
  set(7.5, "normal", GREY);
  txt("Agrocomercial Buenas Prácticas Ltda. · RUT 77.710.650-3 · Plantas de tratamiento de aguas servidas y agua potable desde 2008", M, y);
  y += 2; doc.setDrawColor(GREEN[0], GREEN[1], GREEN[2]); doc.setLineWidth(0.7); doc.line(M, y, W - M, y); y += 4;

  var c1 = 24, c2 = CW / 2 - c1;
  var rows = [["Señor(a)", nombre, q.rut ? "RUT" : "Correo", q.rut || q.correo || "—"],
              ["Lugar", q.lugar || "—", "Atiende", "Miguel Fuenzalida · Hidrofresh"]];
  if (q.rut && q.correo) rows.splice(1, 0, ["Teléfono", q.telefono || "—", "Correo", q.correo]);
  else if (q.telefono) rows.splice(1, 0, ["Teléfono", q.telefono, "", ""]);
  doc.setDrawColor(191, 191, 191); doc.setLineWidth(0.2);
  rows.forEach(function (r) {
    var x = M;
    [[r[0], c1, 1], [r[1], c2, 0], [r[2], c1, 1], [r[3], c2, 0]].forEach(function (c) {
      if (c[2]) { fill(LIGHT); doc.rect(x, y, c[1], 7, "FD"); set(8.5, "bold", NAVY); }
      else { doc.rect(x, y, c[1], 7); set(8.5, "normal"); }
      var t = wrap(c[0], c[1] - 3)[0] || ""; txt(t, x + 1.8, y + 4.7); x += c[1];
    });
    y += 7;
  });
  y += 5;

  para("Estimado(a) " + primer + ":", 10, "bold");
  var quien = personas ? "las aguas servidas de " + personas + " personas" : "las aguas servidas de su proyecto";
  para("Usted necesita tratar " + quien + (q.lugar ? " en " + q.lugar : "") +
    ", cumplir con la Seremi de Salud y no tener problemas de olores ni de rebalse. Le proponemos una planta dimensionada para su caudal real, " +
    "que se entrega con su documentación técnica y con el respaldo de una empresa que fabrica e instala plantas en todo Chile desde 2008.", 9.5);

  section("VALOR DE LA INVERSIÓN");
  var pc = [12, 120, 14, CW - 146], hx = [M, M + pc[0], M + pc[0] + pc[1], M + pc[0] + pc[1] + pc[2]];
  fill(NAVY); doc.rect(M, y, CW, 7, "F"); set(8.5, "bold", [255, 255, 255]);
  txt("Ítem", hx[0] + pc[0] / 2, y + 4.7, { align: "center" }); txt("Descripción", hx[1] + 2, y + 4.7);
  txt("Cant.", hx[2] + pc[2] / 2, y + 4.7, { align: "center" }); txt("Valor neto", W - M - 2, y + 4.7, { align: "right" });
  y += 7;
  var items = C.lineas.map(function (l) { return [l.t, l.d + (l.c > 1 ? " (" + l.c + " × " + hfFmt(l.u) + ")" : ""), l.c * l.u, l.c]; });
  items.forEach(function (it, i) {
    set(9, "bold"); var l1 = wrap(it[0], pc[1] - 4); set(8, "normal"); var l2 = wrap(it[1], pc[1] - 4);
    var h = l1.length * 4 + l2.length * 3.5 + 4; need(h);
    doc.setDrawColor(191, 191, 191); doc.rect(M, y, CW, h);
    [hx[1], hx[2], hx[3]].forEach(function (x) { doc.line(x, y, x, y + h); });
    set(9, "normal"); txt(String(i + 1), hx[0] + pc[0] / 2, y + 5, { align: "center" }); txt(String(it[3]), hx[2] + pc[2] / 2, y + 5, { align: "center" });
    set(9, "bold"); txt(l1, hx[1] + 2, y + 5, { lineHeightFactor: 1.2 });
    set(8, "normal", [51, 51, 51]); txt(l2, hx[1] + 2, y + 5 + l1.length * 4, { lineHeightFactor: 1.25 });
    set(9, "bold"); txt(hfFmt(it[2]), W - M - 2, y + 5, { align: "right" });
    y += h;
  });
  [["Subtotal neto", hfFmt(neto), 0], ["IVA 19 %", hfFmt(iva), 0], ["TOTAL", hfFmt(total), 1]].forEach(function (r) {
    need(7); var t = r[2];
    fill(t ? GREEN : LIGHT); doc.rect(M, y, hx[3] - M, 7, "FD");
    if (t) { fill(GREEN); doc.rect(hx[3], y, pc[3], 7, "FD"); } else doc.rect(hx[3], y, pc[3], 7);
    set(9, "bold", t ? [255, 255, 255] : NAVY); txt(r[0], hx[3] - 2, y + 4.7, { align: "right" });
    set(t ? 10.5 : 9, "bold", t ? [255, 255, 255] : [0, 0, 0]); txt(r[1], W - M - 2, y + 4.8, { align: "right" });
    y += 7;
  });
  if (C.opcionales.length) {
    y += 3; need(12); set(9, "bold", NAVY); txt("Adicionales opcionales (no incluidos en el total; se suman si usted los pide):", M, y + 3); y += 6;
    C.opcionales.forEach(function (l) {
      set(8.5, "bold"); var t1 = wrap(l.t + (l.c > 1 ? " (" + l.c + " un.)" : ""), CW - 40); set(8, "normal"); var t2 = l.d ? wrap(l.d, CW - 40) : [];
      var h = t1.length * 3.8 + t2.length * 3.4 + 3; need(h);
      doc.setDrawColor(191, 191, 191); doc.setLineWidth(0.2); doc.rect(M, y, CW, h);
      set(8.5, "bold"); txt(t1, M + 2, y + 4); set(8, "normal", [51, 51, 51]); if (t2.length) txt(t2, M + 2, y + 4 + t1.length * 3.8);
      set(8.5, "bold"); txt(l.u ? hfFmt(l.c * l.u) + " + IVA" : "A convenir", W - M - 2, y + 4, { align: "right" });
      y += h;
    });
  }
  if (!+q.flete) { y += 1; para("Flete: se informa según comuna y acceso a terreno.", 8, "italic", GREY); }
  if (!+q.asesoria) para("Asesoría de instalación: opcional, se cotiza por visita.", 8, "italic", GREY);

  section("CONDICIONES COMERCIALES");
  var cond = [["Plazo de entrega", (+q.plazo || 10) + " días hábiles desde la orden de compra."],
              ["Validez de la oferta", "30 días."],
              ["Forma de pago", "50 % contra orden de compra y saldo a la entrega de la planta."],
              ["Descuento contado", "3 % sobre la planta por pago al contado."],
              ["Documentación incluida", "Memoria Técnica, Manual de Operación, Plano de Corte y Planta, y Certificado de Garantía."]];
  doc.setDrawColor(191, 191, 191); doc.setLineWidth(0.2);
  cond.forEach(function (r) {
    set(8.5, "normal"); var l = wrap(r[1], CW - 50); var h = Math.max(6.5, l.length * 3.8 + 2.7); need(h);
    fill(LIGHT); doc.rect(M, y, 46, h, "FD"); doc.rect(M + 46, y, CW - 46, h);
    set(8.5, "bold", NAVY); txt(r[0], M + 2, y + 4.4); set(8.5, "normal"); txt(l, M + 48, y + 4.4, { lineHeightFactor: 1.2 });
    y += h;
  });
  y += 2;
  footer();

  doc.addPage(); y = M;
  set(13, "bold", NAVY); txt("Antes de comprar su planta", M, y + 5); set(9, "normal", GREY); txt("Cotización N° " + hfNumRev(q) + " · " + nombre, W - M, y + 5, { align: "right" });
  y += 8; doc.setDrawColor(GREEN[0], GREEN[1], GREEN[2]); doc.setLineWidth(0.7); doc.line(M, y, W - M, y); y += 3;
  section("COMPRE SEGURO: UNA PLANTA DEL TAMAÑO CORRECTO PARA SU CAUDAL");
  if (cap) {
    need(16); fill(LGREEN); doc.setDrawColor(GREEN[0], GREEN[1], GREEN[2]); doc.setLineWidth(0.3);
    doc.rect(M, y, CW, 14, "FD"); fill(GREEN); doc.rect(M, y, 1.6, 14, "F");
    var pm = C.pmTot || personas;
    set(9, "bold", NAVY);
    txt("Planta cotizada: " + (C.mod > 1 ? C.mod + " × " : "") + (q.modelo || "") + " · capacidad hidráulica " + hfNum(cap) + " L/día" + (pm ? " · diseñada para hasta " + pm + " personas" : ""), M + 4, y + 5.5);
    set(9, "bold", GREEN);
    txt(personas ? "Su proyecto: " + personas + " personas" + (!pm || personas <= pm ? "  —  la planta cubre su necesidad" : "") : "Capacidad definida según el caudal informado por usted", M + 4, y + 10.8);
    y += 17;
  }
  para("Una planta se elige por su capacidad hidráulica (litros por día) y su carga orgánica, no por su precio ni por su tamaño a la vista. " +
    "Una planta más chica de lo necesario rebalsa, genera olores, no pasa la fiscalización de la Seremi y termina saliendo más cara. Antes de comprar, verifique:", 9);
  bullet("Que el estanque de la planta tenga un volumen útil de al menos el caudal diario" + (cap ? " (" + hfNum(cap) + " litros)" : "") + ". Hay plantas en el mercado que declaran una capacidad en L/día, pero su estanque no alcanza ese volumen y no responde al caudal real del proyecto.");
  bullet("Que la cotización indique la capacidad en L/día y el número de personas o el caudal que trata. Si no lo dice, desconfíe.");
  bullet("Que la planta venga con Memoria Técnica, Plano de Corte y Planta, Manual de Operación y Certificado de Garantía: son los documentos que pide la Seremi de Salud.");
  bullet("Que la empresa exista: Agrocomercial Buenas Prácticas Ltda., RUT 77.710.650-3, con inicio de actividades en 2008 (verificable en el SII), oficina en Av. Tabancura 1091, Of. 320, Vitacura, donde puede visitarnos.");
  bullet("Pague solo a cuentas a nombre de la empresa y contra orden de compra y factura. Nunca a cuentas personales ni por adelantado total.");

  section("REQUISITOS EN OBRA");
  bullet("Tablero de comando a menos de 5 metros de la planta, sobre una base, con arranque eléctrico de 220 V.");
  bullet("Punto de agua para el llenado inicial y la limpieza de la planta.");
  bullet("Superficie nivelada y firme (radier o base compactada) o excavación según el tipo de instalación.");

  y += 3;
  para("El presente presupuesto NO contempla: empalmes eléctricos, obras civiles, excavaciones, estación elevadora, cámaras, drenes y tuberías de drenaje, fittings, cables eléctricos, tramitaciones y aprobaciones legales, ni el destino final de las aguas tratadas, salvo que se indique en el detalle.", 8, "italic", GREY);

  y += 3;
  para("¿Le acomoda que coordinemos una llamada o visita esta semana para confirmar la ubicación y dejar su planta en fabricación?", 9.5, "bold", NAVY);
  var fotos = (assets.fotos2 || []).filter(Boolean);
  if (fotos.length) {
    var gap = 4, fw = (CW - gap * (fotos.length - 1)) / fotos.length, fh = Math.min(fw * 0.75, H - 14 - 17 - 12 - y - 8);
    if (fh > 30) {
      y += 3;
      fotos.forEach(function (f, i) { doc.addImage(f, "JPEG", M + i * (fw + gap), y, fw, fh); });
      y += fh + 3.5; set(7.5, "italic", GREY); txt("Plantas Hidrofresh fabricadas e instaladas en Chile (imágenes referenciales).", W / 2, y, { align: "center" });
    }
  }
  footer();

  var n = doc.getNumberOfPages();
  for (var i = 1; i <= n; i++) { doc.setPage(i); set(7, "normal", GREY); txt("Cotización N° " + hfNumRev(q) + " · página " + i + " de " + n, W - M, H - 7, { align: "right" }); }
  return doc;
}
export { hfBuildPDF, hfCalc, hfFmt, hfNum, hfNumero, hfNumRev };
