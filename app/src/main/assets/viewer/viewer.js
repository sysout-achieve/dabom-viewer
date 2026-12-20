// 다봄 viewer: detects the format of the opened file and renders it as DOM,
// so the native WebView zoom and find work the same for every format.

const $root = document.getElementById("root");
const LIB = "./lib/";

function setStatus(text) {
  $root.innerHTML = "";
  const div = document.createElement("div");
  div.className = "status";
  div.textContent = text;
  $root.appendChild(div);
}

function showError(title, detail) {
  $root.innerHTML = "";
  const card = document.createElement("div");
  card.className = "error-card";
  const h = document.createElement("h2");
  h.textContent = title;
  const p = document.createElement("p");
  p.textContent = detail;
  card.append(h, p);
  $root.appendChild(card);
}

function setViewport(content) {
  document.querySelector('meta[name="viewport"]').setAttribute("content", content);
}

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = src;
    s.onload = resolve;
    s.onerror = () => reject(new Error("load failed: " + src));
    document.head.appendChild(s);
  });
}

function extOf(name) {
  const m = /\.([a-z0-9]+)$/i.exec(name || "");
  return m ? m[1].toLowerCase() : "";
}

function startsWith(bytes, sig) {
  for (let i = 0; i < sig.length; i++) if (bytes[i] !== sig[i]) return false;
  return true;
}

function asciiHead(bytes, n) {
  let s = "";
  for (let i = 0; i < Math.min(n, bytes.length); i++) s += String.fromCharCode(bytes[i]);
  return s;
}

// ---------------------------------------------------------------- detect
async function detect(bytes, name) {
  const ext = extOf(name);
  if (asciiHead(bytes, 1024).includes("%PDF-")) return "pdf";

  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04])) {
    await loadScript(LIB + "jszip.min.js");
    const zip = await JSZip.loadAsync(bytes);
    if (zip.file("word/document.xml")) return { kind: "docx", zip };
    if (zip.file("xl/workbook.xml")) return "xlsx";
    if (zip.file("Contents/section0.xml") || /hwp/.test((await zip.file("mimetype")?.async("string")) || ""))
      return { kind: "hwpx", zip };
    if (zip.file("ppt/presentation.xml")) return "pptx";
    return "zip";
  }

  if (startsWith(bytes, [0xd0, 0xcf, 0x11, 0xe0])) {
    await loadScript(LIB + "xlsx.full.min.js");
    try {
      const cfb = XLSX.CFB.read(bytes, { type: "array" });
      const names = cfb.FullPaths.map((p) => p.split("/").filter(Boolean).pop() || "");
      if (names.includes("FileHeader")) return "hwp";
      if (names.includes("Workbook") || names.includes("Book")) return "xls";
      if (names.includes("WordDocument")) return "doc";
      if (names.includes("PowerPoint Document")) return "ppt";
    } catch (e) {
      /* fall through to extension */
    }
    if (ext === "hwp") return "hwp";
    if (ext === "xls") return "xls";
    return "unknown";
  }

  if (asciiHead(bytes, 32).startsWith("HWP Document File V3")) return "hwp3";
  if (ext === "csv") return "csv";
  if (["xlsx", "xls"].includes(ext)) return ext;
  if (ext === "hwp") return "hwp";
  if (looksLikeText(bytes)) return "text";
  return "unknown";
}

function looksLikeText(bytes) {
  const n = Math.min(bytes.length, 4096);
  let bad = 0;
  for (let i = 0; i < n; i++) {
    const b = bytes[i];
    if (b === 0) return false;
    if (b < 9 || (b > 13 && b < 32)) bad++;
  }
  return bad / Math.max(n, 1) < 0.02;
}

function decodeText(bytes) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch (e) {
    try {
      return new TextDecoder("euc-kr").decode(bytes);
    } catch (e2) {
      return new TextDecoder("utf-8").decode(bytes);
    }
  }
}

// ---------------------------------------------------------------- PDF
let pdfState = null;

async function renderPdf(bytes, password) {
  const pdfjs = await import(LIB + "pdf.min.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL(LIB + "pdf.worker.min.mjs", location.href).href;
  let doc;
  try {
    doc = await pdfjs.getDocument({
      data: bytes.slice(),
      password,
      cMapUrl: LIB + "cmaps/",
      cMapPacked: true,
      standardFontDataUrl: LIB + "standard_fonts/",
      wasmUrl: LIB + "wasm/",
      iccUrl: LIB + "iccs/",
      isEvalSupported: false,
      enableXfa: false,
    }).promise;
  } catch (e) {
    if (e && e.name === "PasswordException") return askPdfPassword(bytes, password != null);
    throw e;
  }

  setViewport("width=device-width, initial-scale=1, minimum-scale=0.5, maximum-scale=10");
  $root.innerHTML = "";
  const wrap = document.createElement("div");
  wrap.className = "pdf-pages";
  $root.appendChild(wrap);

  const avail = Math.max(document.documentElement.clientWidth - 16, 200);
  const pages = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const base = page.getViewport({ scale: 1 });
    const cssScale = avail / base.width;
    const viewport = page.getViewport({ scale: cssScale });
    const div = document.createElement("div");
    div.className = "pdf-page";
    div.style.width = Math.floor(viewport.width) + "px";
    div.style.height = Math.floor(viewport.height) + "px";
    div.style.setProperty("--scale-factor", cssScale);
    div.style.setProperty("--total-scale-factor", cssScale);
    div.dataset.page = i;
    wrap.appendChild(div);
    const no = document.createElement("div");
    no.className = "pdf-pageno";
    no.textContent = i + " / " + doc.numPages;
    wrap.appendChild(no);
    pages.push({ page, viewport, div, canvas: null, renderedFactor: 0, task: null, visible: false });
  }
  pdfState = { pdfjs, doc, pages, zoom: 1 };

  const io = new IntersectionObserver(
    (entries) => {
      for (const en of entries) {
        const p = pages[Number(en.target.dataset.page) - 1];
        p.visible = en.isIntersecting;
        if (p.visible) drawPdfPage(p);
        else releasePdfPage(p);
      }
    },
    { rootMargin: "150% 0px" }
  );
  pages.forEach((p) => io.observe(p.div));

  // Text layers for every page up front, so find covers the whole document.
  for (const p of pages) {
    try {
      const tl = document.createElement("div");
      tl.className = "textLayer";
      p.div.appendChild(tl);
      const layer = new pdfjs.TextLayer({
        textContentSource: p.page.streamTextContent({ includeMarkedContent: true, disableNormalization: true }),
        container: tl,
        viewport: p.viewport,
      });
      await layer.render();
    } catch (e) {
      /* a page without text is fine */
    }
  }
}

function pixelFactor() {
  const dpr = window.devicePixelRatio || 1;
  const z = pdfState ? pdfState.zoom : 1;
  return Math.min(dpr * Math.max(z, 1), 8);
}

function drawPdfPage(p) {
  const want = pixelFactor();
  if (p.canvas && p.renderedFactor >= want * 0.85) return;
  if (p.task) {
    p.task.cancel();
    p.task = null;
  }
  // Keep each canvas under ~16M pixels.
  const w = p.viewport.width, h = p.viewport.height;
  const factor = Math.min(want, Math.sqrt(16e6 / (w * h)));
  const canvas = document.createElement("canvas");
  canvas.width = Math.floor(w * factor);
  canvas.height = Math.floor(h * factor);
  const ctx = canvas.getContext("2d", { alpha: false });
  const task = p.page.render({
    canvasContext: ctx,
    canvas,
    viewport: p.viewport,
    transform: [factor, 0, 0, factor, 0, 0],
  });
  p.task = task;
  task.promise.then(
    () => {
      if (p.task !== task) return;
      p.task = null;
      if (p.canvas) p.canvas.remove();
      p.canvas = canvas;
      p.renderedFactor = factor;
      p.div.insertBefore(canvas, p.div.firstChild);
    },
    () => {}
  );
}

function releasePdfPage(p) {
  if (p.task) {
    p.task.cancel();
    p.task = null;
  }
  if (p.canvas) {
    p.canvas.width = 0;
    p.canvas.height = 0;
    p.canvas.remove();
    p.canvas = null;
    p.renderedFactor = 0;
  }
}

let zoomTimer = null;
// Called from native onScaleChanged; scale is device pixels per CSS pixel.
window.onZoom = (scale) => {
  if (!pdfState) return;
  pdfState.zoom = scale / (window.devicePixelRatio || 1);
  clearTimeout(zoomTimer);
  zoomTimer = setTimeout(() => pdfState.pages.filter((p) => p.visible).forEach(drawPdfPage), 250);
};

function askPdfPassword(bytes, wrong) {
  $root.innerHTML = "";
  const form = document.createElement("form");
  form.className = "password-form";
  form.innerHTML =
    '<h2>암호가 걸린 PDF예요</h2><input type="password" autocomplete="off" placeholder="암호 입력">' +
    '<button type="submit">열기</button>' +
    (wrong ? '<p class="hint">암호가 맞지 않아요. 다시 입력해 주세요.</p>' : "");
  form.addEventListener("submit", (ev) => {
    ev.preventDefault();
    const pw = form.querySelector("input").value;
    setStatus("여는 중…");
    renderPdf(bytes, pw).catch(failed);
  });
  $root.appendChild(form);
  form.querySelector("input").focus();
}

// ---------------------------------------------------------------- DOCX
async function renderDocx(bytes) {
  await loadScript(LIB + "mammoth.browser.min.js");
  const result = await mammoth.convertToHtml({ arrayBuffer: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) });
  setViewport("width=device-width, initial-scale=1, minimum-scale=0.5, maximum-scale=8");
  $root.innerHTML = "";
  const flow = document.createElement("div");
  flow.className = "flow";
  const sheet = document.createElement("article");
  sheet.className = "sheet";
  sheet.innerHTML = sanitize(result.value);
  sheet.querySelectorAll("table").forEach((t) => {
    const w = document.createElement("div");
    w.className = "table-wrap";
    t.replaceWith(w);
    w.appendChild(t);
  });
  flow.appendChild(sheet);
  $root.appendChild(flow);
}

function sanitize(html) {
  const tpl = document.createElement("template");
  tpl.innerHTML = html;
  tpl.content.querySelectorAll("script, iframe, object, embed, link, meta, style").forEach((n) => n.remove());
  tpl.content.querySelectorAll("*").forEach((el) => {
    for (const a of [...el.attributes]) {
      const v = a.value.trim().toLowerCase();
      if (a.name.startsWith("on")) el.removeAttribute(a.name);
      else if ((a.name === "href" || a.name === "src") && v.startsWith("javascript:")) el.removeAttribute(a.name);
    }
  });
  const div = document.createElement("div");
  div.appendChild(tpl.content);
  return div.innerHTML;
}

// ---------------------------------------------------------------- Spreadsheet
const MAX_ROWS = 3000;
const MAX_COLS = 200;

async function renderSheet(bytes, kind) {
  await loadScript(LIB + "xlsx.full.min.js");
  let wb;
  if (kind === "csv") {
    wb = XLSX.read(decodeText(bytes), { type: "string", raw: false });
  } else {
    wb = XLSX.read(bytes, { type: "array", cellDates: true, cellNF: true, dense: false });
  }
  setViewport("width=device-width, initial-scale=1, minimum-scale=0.15, maximum-scale=8");
  $root.innerHTML = "";

  if (wb.SheetNames.length > 1) {
    const tabs = document.createElement("nav");
    tabs.className = "xl-tabs";
    wb.SheetNames.forEach((n, i) => {
      const a = document.createElement("a");
      a.href = "#sheet-" + i;
      a.textContent = n;
      tabs.appendChild(a);
    });
    $root.appendChild(tabs);
  }

  wb.SheetNames.forEach((n, i) => {
    const ws = wb.Sheets[n];
    const sec = document.createElement("section");
    sec.className = "xl-sheet";
    sec.id = "sheet-" + i;
    if (wb.SheetNames.length > 1) {
      const h = document.createElement("h2");
      h.textContent = n;
      sec.appendChild(h);
    }
    sec.appendChild(sheetTable(ws, sec));
    $root.appendChild(sec);
  });
}

function sheetTable(ws, sec) {
  const table = document.createElement("table");
  table.className = "xl";
  if (!ws || !ws["!ref"]) {
    const p = document.createElement("p");
    p.className = "xl-note";
    p.textContent = "빈 시트예요.";
    return p;
  }
  const full = XLSX.utils.decode_range(ws["!ref"]);
  const r = { s: full.s, e: { r: Math.min(full.e.r, full.s.r + MAX_ROWS - 1), c: Math.min(full.e.c, full.s.c + MAX_COLS - 1) } };

  // merged cells: top-left gets span, covered cells are skipped
  const span = new Map();
  const covered = new Set();
  for (const m of ws["!merges"] || []) {
    span.set(m.s.r + ":" + m.s.c, { rs: m.e.r - m.s.r + 1, cs: m.e.c - m.s.c + 1 });
    for (let rr = m.s.r; rr <= m.e.r; rr++)
      for (let cc = m.s.c; cc <= m.e.c; cc++) if (rr !== m.s.r || cc !== m.s.c) covered.add(rr + ":" + cc);
  }

  const thead = document.createElement("thead");
  const hr = document.createElement("tr");
  hr.appendChild(document.createElement("th"));
  for (let c = r.s.c; c <= r.e.c; c++) {
    const th = document.createElement("th");
    th.textContent = XLSX.utils.encode_col(c);
    hr.appendChild(th);
  }
  thead.appendChild(hr);
  table.appendChild(thead);

  const tbody = document.createElement("tbody");
  const dense = Array.isArray(ws["!data"]);
  for (let rr = r.s.r; rr <= r.e.r; rr++) {
    const tr = document.createElement("tr");
    const th = document.createElement("th");
    th.textContent = String(rr + 1);
    tr.appendChild(th);
    for (let cc = r.s.c; cc <= r.e.c; cc++) {
      const key = rr + ":" + cc;
      if (covered.has(key)) continue;
      const td = document.createElement("td");
      const cell = dense ? ws["!data"][rr]?.[cc] : ws[XLSX.utils.encode_cell({ r: rr, c: cc })];
      if (cell) {
        let text = cell.w;
        if (text == null) text = cell.v instanceof Date ? cell.v.toLocaleDateString("ko-KR") : cell.v == null ? "" : String(cell.v);
        td.textContent = text;
        if (cell.t === "n") td.className = "num";
      }
      const sp = span.get(key);
      if (sp) {
        if (sp.rs > 1) td.rowSpan = Math.min(sp.rs, r.e.r - rr + 1);
        if (sp.cs > 1) td.colSpan = Math.min(sp.cs, r.e.c - cc + 1);
      }
      tr.appendChild(td);
    }
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);

  if (full.e.r > r.e.r || full.e.c > r.e.c) {
    const p = document.createElement("p");
    p.className = "xl-note";
    p.textContent = `시트가 커서 앞부분(${MAX_ROWS.toLocaleString()}행, ${MAX_COLS}열)만 보여드려요. 전체는 ${(full.e.r - full.s.r + 1).toLocaleString()}행이에요.`;
    queueMicrotask(() => sec.appendChild(p));
  }
  return table;
}

// ---------------------------------------------------------------- HWP (5.0, binary)
async function renderHwp(bytes) {
  const { Viewer } = await import(LIB + "hwp.esm.js");
  $root.innerHTML = "";
  const box = document.createElement("div");
  box.className = "hwp-root";
  $root.appendChild(box);
  new Viewer(box, bytes, { type: "array" });

  // hwp.js builds a fixed-height scroll box with its own toolbar; flatten it for the WebView.
  const viewer = box.firstElementChild;
  if (viewer) {
    viewer.style.height = "auto";
    viewer.style.overflow = "visible";
    viewer.style.background = "transparent";
    const kids = [...viewer.children];
    const content = kids[kids.length - 1];
    kids.slice(0, -1).forEach((k) => (k.style.display = "none"));
    if (content) {
      content.style.height = "auto";
      content.style.overflow = "visible";
      content.style.padding = "12px";
      content.querySelectorAll(":scope > div").forEach((pg) => (pg.style.marginBottom = "12px"));
    }
    const first = content && content.querySelector(":scope > div");
    const w = first ? first.getBoundingClientRect().width : 800;
    setViewport("width=device-width, initial-scale=1, minimum-scale=0.5, maximum-scale=10");
    const avail = document.documentElement.clientWidth;
    if (content && w + 24 > avail) content.style.zoom = String(avail / (w + 24));
  }
}

// ---------------------------------------------------------------- HWPX (OWPML)
async function renderHwpx(zip) {
  const parser = new DOMParser();
  const readXml = async (path) => {
    const f = zip.file(path);
    return f ? parser.parseFromString(await f.async("string"), "application/xml") : null;
  };
  const kids = (el, name) => [...el.children].filter((c) => c.localName === name);
  const first = (el, name) => [...el.children].find((c) => c.localName === name);

  // header.xml: character and paragraph shapes
  const header = await readXml("Contents/header.xml");
  const charPr = new Map();
  const paraPr = new Map();
  if (header) {
    for (const cp of header.getElementsByTagNameNS("*", "charPr")) {
      const style = {};
      const h = Number(cp.getAttribute("height"));
      if (h) style.size = h / 100;
      const color = cp.getAttribute("textColor");
      if (color && color !== "#000000") style.color = color;
      if ([...cp.children].some((c) => c.localName === "bold")) style.bold = true;
      if ([...cp.children].some((c) => c.localName === "italic")) style.italic = true;
      const ul = [...cp.children].find((c) => c.localName === "underline");
      if (ul && ul.getAttribute("type") && ul.getAttribute("type") !== "NONE") style.underline = true;
      charPr.set(cp.getAttribute("id"), style);
    }
    for (const pp of header.getElementsByTagNameNS("*", "paraPr")) {
      const align = [...pp.children].find((c) => c.localName === "align");
      paraPr.set(pp.getAttribute("id"), { align: align ? align.getAttribute("horizontal") : null });
    }
  }

  // images
  const binUrls = new Map();
  const binFiles = Object.keys(zip.files).filter((p) => /^BinData\//i.test(p));
  for (const p of binFiles) {
    const id = p.replace(/^BinData\//i, "").replace(/\.[^.]+$/, "");
    const ext = extOf(p);
    const mime = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", bmp: "image/bmp" }[ext];
    if (!mime) continue;
    const blob = new Blob([await zip.file(p).async("uint8array")], { type: mime });
    binUrls.set(id, URL.createObjectURL(blob));
  }

  // sections in order
  const sections = Object.keys(zip.files)
    .filter((p) => /^Contents\/section\d+\.xml$/i.test(p))
    .sort((a, b) => Number(/(\d+)\.xml$/.exec(a)[1]) - Number(/(\d+)\.xml$/.exec(b)[1]));

  const ALIGN = { CENTER: "center", RIGHT: "right", LEFT: "left", JUSTIFY: "justify", DISTRIBUTE: "justify" };

  function renderPara(p) {
    const out = [];
    const el = document.createElement("p");
    const pp = paraPr.get(p.getAttribute("paraPrIDRef"));
    if (pp && ALIGN[pp.align]) el.style.textAlign = ALIGN[pp.align];
    let hasText = false;
    for (const run of kids(p, "run")) {
      const st = charPr.get(run.getAttribute("charPrIDRef")) || {};
      for (const node of run.children) {
        const n = node.localName;
        if (n === "t") {
          const span = document.createElement("span");
          if (st.bold) span.style.fontWeight = "700";
          if (st.italic) span.style.fontStyle = "italic";
          if (st.underline) span.style.textDecoration = "underline";
          if (st.color) span.style.color = st.color;
          if (st.size && st.size !== 10) span.style.fontSize = (st.size / 10).toFixed(2) + "em";
          for (const c of node.childNodes) {
            if (c.nodeType === 3) {
              span.appendChild(document.createTextNode(c.nodeValue));
              if (c.nodeValue.trim()) hasText = true;
            } else if (c.localName === "lineBreak") span.appendChild(document.createElement("br"));
            else if (c.localName === "tab") span.appendChild(document.createTextNode("\u2003"));
          }
          el.appendChild(span);
        } else if (n === "tbl") {
          out.push(renderTable(node));
        } else if (n === "pic") {
          const img = node.getElementsByTagNameNS("*", "img")[0];
          const url = img && binUrls.get(img.getAttribute("binaryItemIDRef"));
          if (url) {
            const im = document.createElement("img");
            im.src = url;
            im.alt = "";
            el.appendChild(im);
            hasText = true;
          }
        } else if (n === "ctrl" || n === "secPr") {
          // header/footer/column controls: skip
        } else {
          // shapes, equations etc.: collect nested paragraphs (e.g. text boxes)
          for (const sub of node.getElementsByTagNameNS("*", "subList")) out.push(...renderSubList(sub));
        }
      }
    }
    if (!hasText && !el.querySelector("img")) el.className = "empty-line";
    return [el, ...out];
  }

  function renderSubList(sub) {
    const res = [];
    for (const p of kids(sub, "p")) res.push(...renderPara(p));
    return res;
  }

  function renderTable(tbl) {
    const wrap = document.createElement("div");
    wrap.className = "table-wrap";
    const table = document.createElement("table");
    for (const tr of kids(tbl, "tr")) {
      const row = document.createElement("tr");
      for (const tc of kids(tr, "tc")) {
        const td = document.createElement("td");
        const spanEl = first(tc, "cellSpan");
        if (spanEl) {
          const cs = Number(spanEl.getAttribute("colSpan") || 1);
          const rs = Number(spanEl.getAttribute("rowSpan") || 1);
          if (cs > 1) td.colSpan = cs;
          if (rs > 1) td.rowSpan = rs;
        }
        const sub = first(tc, "subList");
        if (sub) renderSubList(sub).forEach((n) => td.appendChild(n));
        row.appendChild(td);
      }
      table.appendChild(row);
    }
    wrap.appendChild(table);
    return wrap;
  }

  setViewport("width=device-width, initial-scale=1, minimum-scale=0.5, maximum-scale=8");
  $root.innerHTML = "";
  const flow = document.createElement("div");
  flow.className = "flow hwpx";
  for (const path of sections) {
    const doc = await readXml(path);
    if (!doc) continue;
    const sheet = document.createElement("article");
    sheet.className = "sheet";
    for (const p of kids(doc.documentElement, "p")) renderPara(p).forEach((n) => sheet.appendChild(n));
    flow.appendChild(sheet);
  }
  $root.appendChild(flow);
}

// ---------------------------------------------------------------- Text
function renderText(bytes) {
  setViewport("width=device-width, initial-scale=1, minimum-scale=0.5, maximum-scale=8");
  $root.innerHTML = "";
  const pre = document.createElement("pre");
  pre.className = "plain";
  pre.textContent = decodeText(bytes);
  $root.appendChild(pre);
}

// ---------------------------------------------------------------- main
function failed(e) {
  console.error(e);
  showError("문서를 그리다가 멈췄어요", "파일이 손상됐거나 아직 지원하지 않는 구성이에요. (" + ((e && e.message) || e) + ")");
}

const UNSUPPORTED = {
  doc: ["예전 워드 형식(.doc)은 아직 못 열어요", "워드에서 .docx로 저장해서 보내 달라고 하면 열 수 있어요."],
  ppt: ["파워포인트는 아직 못 열어요", "PDF로 저장한 파일은 열 수 있어요."],
  pptx: ["파워포인트는 아직 못 열어요", "PDF로 저장한 파일은 열 수 있어요."],
  hwp3: ["아주 오래된 한글 형식(HWP 3.0)이에요", "한글 2002 이전 형식은 아직 못 열어요."],
  zip: ["압축 파일이에요", "압축을 풀고 안에 있는 문서를 열어 주세요."],
  unknown: ["어떤 문서인지 알 수 없어요", "PDF, 한글(HWP·HWPX), 워드(DOCX), 엑셀(XLSX·XLS·CSV), 텍스트 파일을 열 수 있어요."],
};

async function main() {
  let info;
  try {
    info = JSON.parse(window.Dabom.docInfo());
  } catch (e) {
    showError("열 문서가 없어요", "처음 화면에서 파일을 골라 주세요.");
    return;
  }
  setStatus("여는 중…");
  let bytes;
  try {
    const res = await fetch(info.url);
    if (!res.ok) throw new Error(String(res.status));
    bytes = new Uint8Array(await res.arrayBuffer());
  } catch (e) {
    showError("파일을 읽을 수 없어요", "파일이 옮겨졌거나 지워졌을 수 있어요. 파일 앱에서 다시 골라 주세요.");
    return;
  }
  if (bytes.length === 0) {
    showError("빈 파일이에요", "내용이 없는 파일이에요.");
    return;
  }

  try {
    const d = await detect(bytes, info.name);
    const kind = typeof d === "string" ? d : d.kind;
    document.body.dataset.kind = kind;
    switch (kind) {
      case "pdf": return await renderPdf(bytes);
      case "docx": return await renderDocx(bytes);
      case "xlsx": case "xls": case "csv": return await renderSheet(bytes, kind);
      case "hwp": return await renderHwp(bytes);
      case "hwpx": return await renderHwpx(d.zip);
      case "text": return renderText(bytes);
      default: {
        const [t, m] = UNSUPPORTED[kind] || UNSUPPORTED.unknown;
        showError(t, m);
      }
    }
  } catch (e) {
    failed(e);
  }
}

main();
