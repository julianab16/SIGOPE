// Exporta un reporte tabular a Excel (.xlsx) o PDF directamente en el navegador,
// sin dependencias ni peticiones al servidor (HU-37 CA2).
//   - Excel: libro .xlsx real (zip sin compresión con las partes mínimas de Office Open XML).
//   - PDF: documento horizontal con Helvetica, paginado, con encabezado y pie.

export type ReporteTabular = {
  titulo: string;
  /** Líneas bajo el título: fecha de generación, usuario, filtros, total (HU-37 CA3). */
  encabezado: string[];
  columnas: { titulo: string; ancho: number /* puntos en el PDF */ }[];
  filas: (string | number)[][];
};

export function descargarArchivo(contenido: Uint8Array, nombre: string, tipo: string) {
  const url = URL.createObjectURL(new Blob([contenido as Uint8Array<ArrayBuffer>], { type: tipo }));
  const enlace = document.createElement("a");
  enlace.href = url;
  enlace.download = nombre;
  document.body.appendChild(enlace);
  enlace.click();
  enlace.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---------------------------------------------------------------------------
// Excel (.xlsx)
// ---------------------------------------------------------------------------

const TABLA_CRC = (() => {
  const tabla = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    tabla[n] = c >>> 0;
  }
  return tabla;
})();
function crc32(datos: Uint8Array) {
  let c = 0xffffffff;
  for (const b of datos) c = TABLA_CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Zip sin compresión (método "store"), suficiente para un .xlsx. */
function zip(archivos: { nombre: string; contenido: string }[]) {
  const codificar = new TextEncoder();
  const partes: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let desplazamiento = 0;
  for (const archivo of archivos) {
    const nombre = codificar.encode(archivo.nombre);
    const datos = codificar.encode(archivo.contenido);
    const crc = crc32(datos);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true); local.setUint16(4, 20, true); local.setUint16(8, 0, true);
    local.setUint32(14, crc, true); local.setUint32(18, datos.length, true); local.setUint32(22, datos.length, true);
    local.setUint16(26, nombre.length, true);
    partes.push(new Uint8Array(local.buffer), nombre, datos);
    const cabecera = new DataView(new ArrayBuffer(46));
    cabecera.setUint32(0, 0x02014b50, true); cabecera.setUint16(4, 20, true); cabecera.setUint16(6, 20, true);
    cabecera.setUint32(16, crc, true); cabecera.setUint32(20, datos.length, true); cabecera.setUint32(24, datos.length, true);
    cabecera.setUint16(28, nombre.length, true); cabecera.setUint32(42, desplazamiento, true);
    central.push(new Uint8Array(cabecera.buffer), nombre);
    desplazamiento += 30 + nombre.length + datos.length;
  }
  const tamanoCentral = central.reduce((s, p) => s + p.length, 0);
  const fin = new DataView(new ArrayBuffer(22));
  fin.setUint32(0, 0x06054b50, true); fin.setUint16(8, archivos.length, true); fin.setUint16(10, archivos.length, true);
  fin.setUint32(12, tamanoCentral, true); fin.setUint32(16, desplazamiento, true);
  const todo = [...partes, ...central, new Uint8Array(fin.buffer)];
  const salida = new Uint8Array(todo.reduce((s, p) => s + p.length, 0));
  let i = 0;
  for (const p of todo) { salida.set(p, i); i += p.length; }
  return salida;
}

const xml = (valor: string) => valor.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const columnaExcel = (indice: number) => { let s = ""; for (let n = indice + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };

export function reporteExcel(reporte: ReporteTabular): Uint8Array {
  const filas: string[] = [];
  let r = 0;
  const fila = (celdas: (string | number)[], negrita = false) => {
    r += 1;
    const xmlCeldas = celdas.map((valor, i) => {
      const ref = `${columnaExcel(i)}${r}`;
      const estilo = negrita ? ' s="1"' : "";
      return typeof valor === "number"
        ? `<c r="${ref}"${estilo}><v>${valor}</v></c>`
        : `<c r="${ref}" t="inlineStr"${estilo}><is><t xml:space="preserve">${xml(valor)}</t></is></c>`;
    }).join("");
    filas.push(`<row r="${r}">${xmlCeldas}</row>`);
  };
  fila([reporte.titulo], true);
  reporte.encabezado.forEach((linea) => fila([linea]));
  r += 1; // fila en blanco
  fila(reporte.columnas.map((c) => c.titulo), true);
  reporte.filas.forEach((f) => fila(f));
  const anchos = reporte.columnas.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${Math.max(10, Math.round(c.ancho / 5.5))}" customWidth="1"/>`).join("");
  const ns = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
  const cabeceraXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  return zip([
    { nombre: "[Content_Types].xml", contenido: `${cabeceraXml}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>` },
    { nombre: "_rels/.rels", contenido: `${cabeceraXml}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>` },
    { nombre: "xl/workbook.xml", contenido: `${cabeceraXml}<workbook ${ns} xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Reporte" sheetId="1" r:id="rId1"/></sheets></workbook>` },
    { nombre: "xl/_rels/workbook.xml.rels", contenido: `${cabeceraXml}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` },
    { nombre: "xl/styles.xml", contenido: `${cabeceraXml}<styleSheet ${ns}><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>` },
    { nombre: "xl/worksheets/sheet1.xml", contenido: `${cabeceraXml}<worksheet ${ns}><cols>${anchos}</cols><sheetData>${filas.join("")}</sheetData></worksheet>` },
  ]);
}

// ---------------------------------------------------------------------------
// PDF
// ---------------------------------------------------------------------------

// Caracteres tipográficos que en WinAnsi tienen código propio.
const WIN_ANSI: Record<string, number> = { "–": 0x96, "—": 0x97, "‘": 0x91, "’": 0x92, "“": 0x93, "”": 0x94, "•": 0x95, "…": 0x85 };
function textoPdf(valor: string) {
  let salida = "";
  for (const caracter of valor) {
    const codigo = WIN_ANSI[caracter] ?? caracter.charCodeAt(0);
    const c = codigo < 256 ? String.fromCharCode(codigo) : "?";
    salida += c === "(" || c === ")" || c === "\\" ? `\\${c}` : c;
  }
  return salida;
}
/** Recorta el texto al ancho de la columna (ancho medio de Helvetica ≈ 0,5 × tamaño). */
const recortar = (valor: string, ancho: number, tamano: number) => {
  const maximo = Math.max(3, Math.floor(ancho / (tamano * 0.52)));
  return valor.length > maximo ? `${valor.slice(0, maximo - 1)}…` : valor;
};

export function reportePdf(reporte: ReporteTabular): Uint8Array {
  const ANCHO = 792, ALTO = 612, MARGEN = 36, TAM = 8.5, INTERLINEA = 14;
  const paginas: string[] = [];
  let ops: string[] = [];
  let y = 0;
  const texto = (x: number, yy: number, valor: string, tamano = TAM, negrita = false, color = "0.17 0.17 0.17") =>
    ops.push(`BT ${color} rg /${negrita ? "F2" : "F1"} ${tamano} Tf ${x.toFixed(1)} ${yy.toFixed(1)} Td (${textoPdf(valor)}) Tj ET`);
  const encabezadoTabla = () => {
    ops.push(`0.96 0.72 0 rg ${MARGEN} ${(y - 4).toFixed(1)} ${ANCHO - 2 * MARGEN} 16 re f`);
    let x = MARGEN + 4;
    for (const c of reporte.columnas) { texto(x, y, recortar(c.titulo, c.ancho - 6, TAM), TAM, true); x += c.ancho; }
    y -= INTERLINEA + 4;
  };
  const nuevaPagina = (primera: boolean) => {
    if (ops.length) paginas.push(ops.join("\n"));
    ops = [];
    y = ALTO - MARGEN - 8;
    if (primera) {
      texto(MARGEN, y, reporte.titulo, 16, true);
      y -= 22;
      for (const linea of reporte.encabezado) { texto(MARGEN, y, recortar(linea, ANCHO - 2 * MARGEN, 9), 9, false, "0.35 0.35 0.35"); y -= 13; }
      y -= 8;
    }
    encabezadoTabla();
  };
  nuevaPagina(true);
  reporte.filas.forEach((fila, indice) => {
    if (y < MARGEN + 24) nuevaPagina(false);
    if (indice % 2 === 1) ops.push(`0.96 0.965 0.97 rg ${MARGEN} ${(y - 4).toFixed(1)} ${ANCHO - 2 * MARGEN} ${INTERLINEA} re f`);
    let x = MARGEN + 4;
    fila.forEach((valor, i) => { const c = reporte.columnas[i]; texto(x, y, recortar(String(valor), c.ancho - 6, TAM), TAM); x += c.ancho; });
    y -= INTERLINEA;
  });
  if (!reporte.filas.length) { texto(MARGEN + 4, y, "No hay registros para los filtros seleccionados.", TAM, false, "0.4 0.4 0.4"); }
  paginas.push(ops.join("\n"));

  // Pie con numeración en cada página.
  const contenidos = paginas.map((contenido, i) =>
    `${contenido}\nBT 0.5 0.5 0.5 rg /F1 8 Tf ${MARGEN} 20 Td (${textoPdf(`${reporte.titulo} · Página ${i + 1} de ${paginas.length}`)}) Tj ET`);

  const objetos: string[] = [];
  const agregar = (o: string) => { objetos.push(o); return objetos.length; };
  const catalogo = agregar("");
  const raiz = agregar("");
  const f1 = agregar("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  const f2 = agregar("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  const hojas = contenidos.map((contenido) => {
    const flujo = agregar(`<< /Length ${contenido.length} >>\nstream\n${contenido}\nendstream`);
    return agregar(`<< /Type /Page /Parent ${raiz} 0 R /MediaBox [0 0 ${ANCHO} ${ALTO}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> /Contents ${flujo} 0 R >>`);
  });
  objetos[catalogo - 1] = `<< /Type /Catalog /Pages ${raiz} 0 R >>`;
  objetos[raiz - 1] = `<< /Type /Pages /Kids [${hojas.map((h) => `${h} 0 R`).join(" ")}] /Count ${hojas.length} >>`;

  let salida = "%PDF-1.4\n%âãÏÓ\n";
  const posiciones: number[] = [];
  objetos.forEach((o, i) => { posiciones.push(salida.length); salida += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = salida.length;
  salida += `xref\n0 ${objetos.length + 1}\n0000000000 65535 f \n${posiciones.map((p) => `${String(p).padStart(10, "0")} 00000 n \n`).join("")}`;
  salida += `trailer\n<< /Size ${objetos.length + 1} /Root ${catalogo} 0 R >>\nstartxref\n${xref}\n%%EOF`;
  // Cada carácter ya es un byte (Latin-1/WinAnsi).
  return Uint8Array.from(salida, (c) => c.charCodeAt(0));
}
