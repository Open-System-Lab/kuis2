/*
 * Scratch blocks plugin for LearnHarness/kuis2.
 * Vendored scratchblocks v3.7.2 (MIT, Tim Radvan) — see THIRD-PARTY.md.
 * No network: renderer, icons and Indonesian translation are bundled files.
 *
 * The fence uses the block-map dialect (one instruction per line,
 * indentation = nesting, `selain itu`/`else`, bare operands) and is
 * normalised to scratchblocks' canonical Indonesian syntax before parsing.
 */
import scratchblocks from "./assets/scratchblocks.js";
import idLocale from "./assets/scratchblocks-id.js";

const STYLE = "scratch3";
const SCALE = 0.675;
const COPY_RESET_MS = 1400;

// Teach the Indonesian locale the dialect's Scratch 3 names/abbreviations.
const locale = JSON.parse(JSON.stringify(idLocale));
locale.commands.CONTROL_IF = "jika %1 maka";
locale.commands.CONTROL_ELSE = "selain itu";
locale.commands.CONTROL_FOREVER = "selalu";
locale.commands.LOOKS_SAYFORSECS = "katakan %1 selama %2 detik";
locale.commands.LOOKS_THINKFORSECS = "pikirkan %1 selama %2 detik";
locale.aliases = Object.assign({}, locale.aliases || {}, {
  "jika %1": "CONTROL_IF",
  "jika tidak": "CONTROL_ELSE",
  "selamanya": "CONTROL_FOREVER",
});
scratchblocks.loadLanguages({ id: locale });

/** Split optional `caption:` metadata from the block script. */
function readFence(source) {
  let caption = "";
  const script = [];
  for (const line of source.replace(/\r/g, "").split("\n")) {
    const match = /^\s*caption\s*:\s*(.*)$/i.exec(line);
    if (match && !caption) { caption = match[1].trim(); continue; }
    script.push(line);
  }
  return { caption, script: script.join("\n").trim() };
}

/* ---------------------------- dialect normaliser --------------------------- */

/** Split at top-level whitespace (respecting "strings", [..], (..), <..>). */
function splitTop(text) {
  const out = [];
  let depth = 0, quote = false, start = -1;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"' && text[i - 1] !== "\\") { quote = !quote; if (start < 0) start = i; continue; }
    if (quote) continue;
    if ("([<".includes(ch)) { if (depth === 0 && start < 0) start = i; depth++; continue; }
    if (")]>".includes(ch)) { depth = Math.max(0, depth - 1); continue; }
    if (depth === 0 && /\s/.test(ch)) {
      if (start >= 0) { out.push(text.slice(start, i)); start = -1; }
    } else if (start < 0) start = i;
  }
  if (start >= 0) out.push(text.slice(start));
  return out;
}

function splitOnce(text, separator) {
  let depth = 0, quote = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"' && text[i - 1] !== "\\") { quote = !quote; continue; }
    if (quote) continue;
    if ("([<".includes(ch)) depth++;
    else if (")]>".includes(ch)) depth = Math.max(0, depth - 1);
    if (depth === 0 && text.startsWith(separator, i)) {
      return [text.slice(0, i), text.slice(i + separator.length)];
    }
  }
  return null;
}

function unwrapString(text) {
  return text.length >= 2 && text.startsWith('"') && text.endsWith('"')
    ? text.slice(1, -1).replace(/\\"/g, '"')
    : null;
}

const REPORTERS = [
  ["gabungkan ", 2],
  ["pilih acak ", 2],
  ["panjang dari ", 1],
  ["bulatkan ", 1],
];

function fmtInput(raw) {
  const text = raw.trim();
  if (!text) return "()";
  const str = unwrapString(text);
  if (str !== null) return `[${str}]`;
  if (text.startsWith("[") && text.endsWith("]")) return text;
  if (text.startsWith("<") && text.endsWith(">")) return fmtCond(text);
  if (/^-?\d+(?:\.\d+)?$/.test(text)) return `(${text})`;

  if (text.startsWith("(") && text.endsWith(")")) {
    const inner = text.slice(1, -1).trim();
    for (const [prefix] of REPORTERS) {
      if (inner.startsWith(prefix)) {
        const rest = inner.slice(prefix.length).trim();
        if (prefix === "pilih acak ") {
          const pair = splitOnce(rest, " sampai ") || splitOnce(rest, " to ");
          const args = pair ? [fmtInput(pair[0]), fmtInput(pair[1])] : splitTop(rest).map(fmtInput);
          return `(pilih acak ${args[0]} sampai ${args[1]})`;
        }
        const args = splitTop(rest).map(fmtInput);
        return `(${prefix.trim()} ${args.join(" ")})`;
      }
    }
    // Infix arithmetic: (Score + 1), (10 - 2), ...
    for (const op of [" + ", " - ", " * ", " / ", " mod "]) {
      const pair = splitOnce(inner, op);
      if (pair) return `(${fmtInput(pair[0])} ${op.trim()} ${fmtInput(pair[1])})`;
    }
    // Already-canonical nested reporter: (gabungkan [x] (Score))
    const parts = splitTop(inner);
    if (parts.length >= 2) return `(${parts[0]} ${parts.slice(1).map(fmtInput).join(" ")})`;
    return `(${fmtInput(inner)})`;
  }
  // Bare variable / expression name.
  return `(${text})`;
}

function fmtCond(raw) {
  let text = raw.trim();
  if (text.startsWith("<") && text.endsWith(">")) text = text.slice(1, -1).trim();
  for (const logical of [" dan ", " atau "]) {
    const pair = splitOnce(text, logical);
    if (pair) return `<${fmtCond(pair[0])}${logical}${fmtCond(pair[1])}>`;
  }
  for (const op of [" >= ", " <= ", " > ", " < ", " = ", ">=", "<=", ">", "<", "="]) {
    const pair = splitOnce(text, op);
    if (pair) return `<${fmtInput(pair[0])} ${op.trim()} ${fmtInput(pair[1])}>`;
  }
  return `<${fmtInput(text)}>`;
}

function normaliseScript(script) {
  const out = [];
  for (const original of script.split("\n")) {
    const match = /^(\s*)(.*)$/.exec(original);
    const indent = match[1];
    let line = match[2].trim();
    if (!line || line.startsWith("//") || line.startsWith("#")) { out.push(original); continue; }
    let m;
    if (/^(selain itu|else)$/i.test(line)) line = "selain itu";
    else if (/^(selalu|forever)$/i.test(line)) line = "selalu";
    else if (/^(selesai|end)$/i.test(line)) line = "selesai";
    else if (/^ketika bendera hijau diklik$/i.test(line)) line = "ketika bendera hijau diklik";
    else if ((m = /^ulangi\s+(.+?)(?:\s+kali)?$/i.exec(line))) {
      line = `ulangi ${fmtInput(m[1])} kali`;
    } else if ((m = /^jika\s+(.+?)(?:\s+maka)?$/i.exec(line))) {
      line = `jika ${fmtCond(m[1])} maka`;
    } else if ((m = /^(katakan|pikirkan|berpikir)\s+(.+?)\s+selama\s+(.+?)\s*(?:dtk|detik)$/i.exec(line))) {
      const verb = m[1].toLowerCase() === "berpikir" ? "pikirkan" : m[1].toLowerCase();
      line = `${verb} ${fmtInput(m[2])} selama ${fmtInput(m[3])} detik`;
    } else if ((m = /^(katakan|pikirkan|berpikir)\s+(.+)$/i.exec(line))) {
      const verb = m[1].toLowerCase() === "berpikir" ? "pikirkan" : m[1].toLowerCase();
      line = `${verb} ${fmtInput(m[2])}`;
    } else if ((m = /^(atur|ubah)\s+([xy])\s+(ke|sebesar|oleh)\s+(.+)$/i.exec(line))) {
      const prep = m[3].toLowerCase() === "ke" ? "ke" : "sebesar";
      line = `${m[1].toLowerCase()} ${m[2].toLowerCase()} ${prep} ${fmtInput(m[4])}`;
    } else if ((m = /^atur\s+(.+?)\s+ke\s+(.+)$/i.exec(line))) {
      const variable = m[1].replace(/^\[|\]$/g, "").replace(/\s+v$/, "").trim();
      line = `atur [${variable}] ke ${fmtInput(m[2])}`;
    } else if ((m = /^ubah\s+(.+?)\s+(?:oleh|sebesar)\s+(.+)$/i.exec(line))) {
      const variable = m[1].replace(/^\[|\]$/g, "").replace(/\s+v$/, "").trim();
      line = `ubah [${variable}] sebesar ${fmtInput(m[2])}`;
    } else if ((m = /^gerak\s+(.+?)\s+langkah$/i.exec(line))) {
      line = `gerak ${fmtInput(m[1])} langkah`;
    } else if ((m = /^putar ke (kanan|kiri)\s+(.+?)\s+derajat$/i.exec(line))) {
      const turn = m[1].toLowerCase() === "kanan" ? "@turnRight" : "@turnLeft";
      line = `putar ${turn} ${fmtInput(m[2])} derajat`;
    } else if ((m = /^pergi ke x:\s*(.+?)\s+y:\s*(.+)$/i.exec(line))) {
      line = `pergi ke x: ${fmtInput(m[1])} y: ${fmtInput(m[2])}`;
    } else if ((m = /^tunggu\s+(.+?)\s*(?:dtk|detik)$/i.exec(line))) {
      line = `tunggu ${fmtInput(m[1])} detik`;
    }
    out.push(indent + line);
  }
  return out.join("\n");
}

function hasObsolete(node, seen = new Set()) {
  if (!node || typeof node !== "object" || seen.has(node)) return false;
  seen.add(node);
  if (node.info && node.info.category === "obsolete") return true;
  for (const child of node.children || []) {
    if (hasObsolete(child, seen)) return true;
    if (child && child.isScript) for (const block of child.blocks || []) if (hasObsolete(block, seen)) return true;
  }
  if (node.isScript) for (const block of node.blocks || []) if (hasObsolete(block, seen)) return true;
  return false;
}

/* ------------------------------- mount ------------------------------------ */

function fallback(container, source, reason) {
  const doc = container.ownerDocument;
  const box = doc.createElement("div");
  box.className = "lh-scratch-fallback";
  box.setAttribute("data-testid", "scratch-fallback");
  if (reason) {
    const note = doc.createElement("div");
    note.className = "lh-scratch-fallback__note";
    note.textContent = reason;
    box.appendChild(note);
  }
  const pre = doc.createElement("pre");
  pre.textContent = source;
  box.appendChild(pre);
  container.appendChild(box);
  return () => box.remove();
}

function mount(container, block) {
  const source = block.source ?? "";
  if (block.incomplete) return fallback(container, source, "");
  const { caption, script } = readFence(source);
  if (!script) return fallback(container, source, "Empty Scratch block.");
  let svg;
  try {
    const normalised = normaliseScript(script);
    const parsed = scratchblocks.parse(normalised, { languages: ["id"] });
    if (!parsed || !Array.isArray(parsed.scripts) || parsed.scripts.every((s) => s.isEmpty)) {
      throw new Error("No Scratch blocks found in this fence.");
    }
    if (hasObsolete(parsed)) throw new Error("Unrecognised Scratch block.");
    svg = scratchblocks.render(parsed, { style: STYLE, scale: SCALE });
  } catch (error) {
    return fallback(container, source, `Could not render Scratch blocks: ${error instanceof Error ? error.message : "parse error"}`);
  }

  const doc = container.ownerDocument;
  const figure = doc.createElement("figure");
  figure.className = "lh-scratch-figure";
  figure.setAttribute("data-testid", "scratch-blocks");
  figure.setAttribute("data-style", STYLE);

  if (caption) {
    const cap = doc.createElement("figcaption");
    cap.className = "lh-scratch-caption";
    cap.textContent = caption;
    figure.appendChild(cap);
  }

  const scroller = doc.createElement("div");
  scroller.className = "lh-scratch-scroll";
  scroller.appendChild(svg);
  figure.appendChild(scroller);

  let timer = null;
  const copy = doc.createElement("button");
  copy.type = "button";
  copy.className = "lh-scratch-copy";
  copy.textContent = "Copy as text";
  copy.setAttribute("aria-label", "Copy Scratch script as text");
  copy.addEventListener("click", () => {
    const text = source.trim();
    const done = () => {
      copy.textContent = "Copied";
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { copy.textContent = "Copy as text"; timer = null; }, COPY_RESET_MS);
    };
    try {
      if (navigator.clipboard?.writeText) void navigator.clipboard.writeText(text).then(done, () => {});
      else {
        const area = doc.createElement("textarea");
        area.value = text;
        area.style.position = "fixed";
        area.style.opacity = "0";
        doc.body.appendChild(area);
        area.select();
        try { doc.execCommand("copy"); done(); } finally { area.remove(); }
      }
    } catch { /* clipboard unavailable — leave the rendered blocks */ }
  });
  figure.appendChild(copy);
  container.appendChild(figure);

  const cleanup = () => {
    if (timer) { clearTimeout(timer); timer = null; }
    figure.remove();
  };
  block.signal?.addEventListener("abort", cleanup, { once: true });
  return cleanup;
}

export function activate(ctx) {
  const unregister = ctx.registerCodeBlock({ language: "scratch", mount });
  ctx.cleanup(unregister);
  return unregister;
}
