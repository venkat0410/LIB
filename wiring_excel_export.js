// ============================================================
// WIRING OPTION — ZERO-DEPENDENCY OOXML (.xlsx) EXPORTER
// Generates a formatted Microsoft Excel workbook matching the
// 2-section (Conductor A / Insulation B) A:N reference layout
// with merged headers, borders, fills, and live Excel formulas.
// ============================================================

(function (global) {
  "use strict";

  const CRC_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) {
        c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      }
      table[i] = c >>> 0;
    }
    return table;
  })();

  function crc32(bytes) {
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) {
      crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  function escapeXml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&apos;");
  }

  function colLetter(colIdxZeroBased) {
    let n = colIdxZeroBased + 1;
    let s = "";
    while (n > 0) {
      const r = (n - 1) % 26;
      s = String.fromCharCode(65 + r) + s;
      n = Math.floor((n - 1) / 26);
    }
    return s;
  }

  /**
   * Builds an uncompressed ZIP archive (STORE method) from [{ name, data: Uint8Array }].
   */
  function buildZip(files) {
    const encoder = new TextEncoder();
    const localParts = [];
    const centralParts = [];
    let offset = 0;

    for (const file of files) {
      const nameBytes = encoder.encode(file.name);
      const data = file.data instanceof Uint8Array ? file.data : encoder.encode(file.data);
      const crc = crc32(data);
      const size = data.length;

      // Local file header (30 bytes + name)
      const localHeader = new ArrayBuffer(30 + nameBytes.length);
      const lv = new DataView(localHeader);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 20, true); // version needed
      lv.setUint16(6, 0x0800, true); // UTF-8 flag
      lv.setUint16(8, 0, true); // compression: STORE
      lv.setUint16(10, 0, true); // mod time
      lv.setUint16(12, 0x5421, true); // mod date
      lv.setUint32(14, crc, true);
      lv.setUint32(18, size, true);
      lv.setUint32(22, size, true);
      lv.setUint16(26, nameBytes.length, true);
      lv.setUint16(28, 0, true);
      new Uint8Array(localHeader, 30).set(nameBytes);

      const localBytes = new Uint8Array(localHeader);
      localParts.push(localBytes, data);

      // Central directory header (46 bytes + name)
      const centralHeader = new ArrayBuffer(46 + nameBytes.length);
      const cv = new DataView(centralHeader);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, 0, true);
      cv.setUint16(12, 0, true);
      cv.setUint16(14, 0x5421, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, size, true);
      cv.setUint32(24, size, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint16(30, 0, true);
      cv.setUint16(32, 0, true);
      cv.setUint16(34, 0, true);
      cv.setUint16(36, 0, true);
      cv.setUint32(38, 0, true);
      cv.setUint32(42, offset, true);
      new Uint8Array(centralHeader, 46).set(nameBytes);

      centralParts.push(new Uint8Array(centralHeader));
      offset += localBytes.length + size;
    }

    const centralSize = centralParts.reduce((sum, p) => sum + p.length, 0);
    const eocd = new ArrayBuffer(22);
    const ev = new DataView(eocd);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(4, 0, true);
    ev.setUint16(6, 0, true);
    ev.setUint16(8, files.length, true);
    ev.setUint16(10, files.length, true);
    ev.setUint32(12, centralSize, true);
    ev.setUint32(16, offset, true);
    ev.setUint16(20, 0, true);

    const totalSize = offset + centralSize + 22;
    const out = new Uint8Array(totalSize);
    let pos = 0;
    for (const part of localParts) {
      out.set(part, pos);
      pos += part.length;
    }
    for (const part of centralParts) {
      out.set(part, pos);
      pos += part.length;
    }
    out.set(new Uint8Array(eocd), pos);
    return out;
  }

  /**
   * Stylesheet indices:
   * 0: Default
   * 1: Title banner (bold 12pt, light blue fill, thin border, left)
   * 2: Note banner (italic/bold 10pt, soft amber fill, thin border, left)
   * 3: Section banner (bold 11pt, slate-blue fill, white text, thin border, left)
   * 4: Table header (bold 10pt, light gray-blue fill, thin border, center/wrap)
   * 5: Data text left (thin border, left)
   * 6: Data center (thin border, center)
   * 7: Data numeric 2-dec (thin border, right/center)
   * 8: Data numeric integer (thin border, center)
   * 9: Data highlight drill/pad (bold, soft green fill, thin border, center)
   */
  function buildStylesXml() {
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="2">
    <numFmt numFmtId="164" formatCode="0.00"/>
    <numFmt numFmtId="165" formatCode="0"/>
  </numFmts>
  <fonts count="6">
    <font><sz val="10"/><name val="Calibri"/></font>
    <font><b/><sz val="12"/><color rgb="FF0F172A"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FF78350F"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FF0F172A"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FF065F46"/><name val="Calibri"/></font>
  </fonts>
  <fills count="7">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFDBEAFE"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFEF3C7"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF1E3A8A"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFE2E8F0"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFD1FAE5"/></patternFill></fill>
  </fills>
  <borders count="2">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border>
      <left style="thin"><color rgb="FF94A3B8"/></left>
      <right style="thin"><color rgb="FF94A3B8"/></right>
      <top style="thin"><color rgb="FF94A3B8"/></top>
      <bottom style="thin"><color rgb="FF94A3B8"/></bottom>
      <diagonal/>
    </border>
  </borders>
  <cellStyleXfs count="1">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
  </cellStyleXfs>
  <cellXfs count="10">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="0" fontId="2" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="0" fontId="3" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="0" fontId="4" fillId="5" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="165" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="165" fontId="5" fillId="6" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
  </cellXfs>
</styleSheet>`;
  }

  function cellXml(ref, styleIdx, value, formula = null) {
    if (formula) {
      const cached = typeof value === "number" && Number.isFinite(value) ? `<v>${value}</v>` : "";
      return `<c r="${ref}" s="${styleIdx}"><f>${escapeXml(formula)}</f>${cached}</c>`;
    }
    if (value === null || value === undefined || value === "") {
      return `<c r="${ref}" s="${styleIdx}"/>`;
    }
    if (typeof value === "number" && Number.isFinite(value)) {
      return `<c r="${ref}" s="${styleIdx}"><v>${value}</v></c>`;
    }
    return `<c r="${ref}" t="inlineStr" s="${styleIdx}"><is><t>${escapeXml(value)}</t></is></c>`;
  }

  /**
   * Builds the worksheet XML matching the 14-column (A:N) reference template.
   */
  function buildWiringWorksheetXml(rows, options = {}) {
    const componentName = (options.componentName || "").trim();
    const leastAwg = options.leastAwg || 26;
    const merges = [];
    const sheetRows = [];
    let r = 1;

    const addMergedBanner = (text, styleIdx, height = 22) => {
      const cells = [];
      for (let c = 0; c < 14; c++) {
        cells.push(cellXml(`${colLetter(c)}${r}`, styleIdx, c === 0 ? text : ""));
      }
      sheetRows.push(`<row r="${r}" ht="${height}" customHeight="1">${cells.join("")}</row>`);
      merges.push(`A${r}:N${r}`);
      r++;
    };

    const addSectionHeader = (diaHeaderText, totalHeaderText) => {
      const topRow = r;
      const subRow = r + 1;

      const topLabels = [
        "SI. NO.",
        "Pin No.",
        "Pin Name",
        "Current Rating Amps",
        "Not considered only for Ref",
        "",
        "",
        "AWg No. of Strands Dia of Strand",
        diaHeaderText,
        totalHeaderText,
        "Total Dia = ((J+0.2)*39.3701) mils",
        "Req Drill in PCB (mils)",
        "Soldering Points",
        "Remarks",
      ];

      const subLabels = [
        "",
        "",
        "",
        "",
        "Pin Dia(mm)",
        "AWG",
        "AWG Max Amps",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
      ];

      const topCells = topLabels.map((lbl, c) => cellXml(`${colLetter(c)}${topRow}`, 4, lbl));
      const subCells = subLabels.map((lbl, c) => cellXml(`${colLetter(c)}${subRow}`, 4, lbl));

      sheetRows.push(`<row r="${topRow}" ht="28" customHeight="1">${topCells.join("")}</row>`);
      sheetRows.push(`<row r="${subRow}" ht="22" customHeight="1">${subCells.join("")}</row>`);

      // Merge vertical headers (A..D, H..N) and horizontal group (E..G)
      [0, 1, 2, 3, 7, 8, 9, 10, 11, 12, 13].forEach((c) => {
        merges.push(`${colLetter(c)}${topRow}:${colLetter(c)}${subRow}`);
      });
      merges.push(`E${topRow}:G${topRow}`);

      r += 2;
    };

    const addSectionRows = (sectionType) => {
      rows.forEach((row, idx) => {
        const siNo = idx + 1;
        const isUnwired = Boolean(row.isUnwired || !row.wire);
        const cells = [];

        cells.push(cellXml(`A${r}`, 8, siNo));
        cells.push(cellXml(`B${r}`, 6, row.pinNo));
        cells.push(cellXml(`C${r}`, 5, row.pinName));

        if (isUnwired) {
          cells.push(cellXml(`D${r}`, 7, row.currentA > 0 ? row.currentA : ""));
          cells.push(cellXml(`E${r}`, 7, row.pinDiaMm > 0 ? row.pinDiaMm : ""));
          for (let c = 5; c < 13; c++) {
            cells.push(cellXml(`${colLetter(c)}${r}`, 6, ""));
          }
          cells.push(cellXml(`N${r}`, 5, row.remark || ""));
        } else {
          const w = row.wire;
          const qty = row.wireCount || 1;
          const mult = sectionType === "A" ? 3 * qty : 2 * qty;
          const diaVal = sectionType === "A" ? w.conductorDiaMm : w.insulationDiaMm;
          const spanMm = diaVal * mult;
          const hasPinDia = row.pinDiaMm > 0;
          const totalMm = hasPinDia ? Math.max(spanMm, row.pinDiaMm) : spanMm;
          const totalMils = (totalMm + 0.2) * 39.3701;
          const drillMils = Math.ceil(totalMils) % 2 === 0 ? Math.ceil(totalMils) : Math.ceil(totalMils) + 1;

          const totalFormula = hasPinDia ? `MAX(${mult}*I${r},E${r})` : `${mult}*I${r}`;
          const milsFormula = `(J${r}+0.2)*39.3701`;
          const drillFormula = `CEILING(K${r},2)`;

          cells.push(cellXml(`D${r}`, 7, row.currentA));
          cells.push(cellXml(`E${r}`, 7, hasPinDia ? row.pinDiaMm : ""));
          cells.push(cellXml(`F${r}`, 6, qty > 1 ? `${qty}x${w.awg}` : w.awg));
          cells.push(cellXml(`G${r}`, 7, w.currentA * qty));
          cells.push(cellXml(`H${r}`, 6, w.strandAwg));
          cells.push(cellXml(`I${r}`, 7, diaVal));
          cells.push(cellXml(`J${r}`, 7, totalMm, totalFormula));
          cells.push(cellXml(`K${r}`, 7, totalMils, milsFormula));
          cells.push(cellXml(`L${r}`, 9, drillMils, drillFormula));

          if (sectionType === "A") {
            const solderPt = w.conductorDiaMm * 39.3701 + 10;
            cells.push(cellXml(`M${r}`, 7, solderPt, `(I${r}*39.3701)+10`));
          } else {
            cells.push(cellXml(`M${r}`, 6, ""));
          }

          cells.push(cellXml(`N${r}`, 5, row.remark || ""));
        }

        sheetRows.push(`<row r="${r}" ht="20" customHeight="1">${cells.join("")}</row>`);
        r++;
      });
    };

    // Row 1–3: Title & Section A Banner
    addMergedBanner(
      componentName ? `Component name / number: ${componentName}` : "Component name / number",
      1,
      24
    );
    addMergedBanner(
      `${leastAwg} AWG wire is considered for wiring option. Least wiring option`,
      2,
      20
    );
    addMergedBanner(
      "DIA over Conductor (A) - Take the Max Value for Pin Dia between A and B",
      3,
      22
    );

    // Section A Table
    addSectionHeader("Conductor Dia (mm)", "Total Dia (3xCable COND) mm");
    addSectionRows("A");

    // Blank separator row
    sheetRows.push(`<row r="${r}" ht="14" customHeight="1"/>`);
    r++;

    // Section B Banner & Table
    addMergedBanner(
      "DIA over insulation (B) - Take the Max Value for Pin Dia between A and B",
      3,
      22
    );
    addSectionHeader("Dia over insulation (mm)", "Total Dia=(2xCable over insulation) mm");
    addSectionRows("B");

    const colWidths = [8, 9, 18, 14, 12, 9, 13, 18, 16, 18, 20, 16, 16, 26];
    const colsXml = colWidths
      .map((w, idx) => `<col min="${idx + 1}" max="${idx + 1}" width="${w}" customWidth="1"/>`)
      .join("");

    const mergeXml =
      merges.length > 0
        ? `<mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${m}"/>`).join("")}</mergeCells>`
        : "";

    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetViews><sheetView workbookViewId="0"/></sheetViews>
  <sheetFormatPr defaultRowHeight="18"/>
  <cols>${colsXml}</cols>
  <sheetData>${sheetRows.join("")}</sheetData>
  ${mergeXml}
</worksheet>`;
  }

  /**
   * Generates a binary .xlsx Blob/Uint8Array matching the reference Excel template.
   */
  function generateWiringXlsxBytes(rows, options = {}) {
    const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`;

    const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

    const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="Wiring Option" sheetId="1" r:id="rId1"/>
  </sheets>
</workbook>`;

    const workbookRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

    return buildZip([
      { name: "[Content_Types].xml", data: contentTypes },
      { name: "_rels/.rels", data: rootRels },
      { name: "xl/workbook.xml", data: workbook },
      { name: "xl/_rels/workbook.xml.rels", data: workbookRels },
      { name: "xl/styles.xml", data: buildStylesXml() },
      { name: "xl/worksheets/sheet1.xml", data: buildWiringWorksheetXml(rows, options) },
    ]);
  }

  global.WiringExcelExport = {
    generateWiringXlsxBytes,
    buildWiringWorksheetXml,
  };
})(typeof window !== "undefined" ? window : globalThis);
