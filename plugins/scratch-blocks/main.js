/*
 * Scratch blocks plugin for LearnHarness/kuis2.
 * Vendored scratchblocks v3.7.2 (MIT, Tim Radvan) — see THIRD-PARTY.md.
 * No network: renderer, icons and Indonesian translation are bundled files.
 *
 * English is the default Scratch 3 block language; the Indonesian locale stays
 * loaded as a secondary language. The fence uses the block-map dialect (one
 * instruction per line, indentation = nesting, `else`/`selain itu`, bare
 * operands) and is normalised to scratchblocks' canonical syntax before parsing.
 * Text inside `[brackets]` is a literal name and is never rewritten.
 */
import scratchblocks from "./assets/scratchblocks.js";
import idLocale from "./assets/scratchblocks-id.js";

const STYLE = "scratch3";
const SCALE = 0.675;
const COPY_RESET_MS = 1400;

// Indonesian locale (secondary): teach it the dialect's Scratch 3 names.
const locale = JSON.parse(JSON.stringify(idLocale));
locale.commands.CONTROL_ELSE = "selain itu";
locale.commands.CONTROL_FOREVER = "selalu";
locale.commands.CONTROL_REPEAT = "ulangi %1";
locale.commands.DATA_CHANGEVARIABLEBY = "ubah %1 oleh %2";
locale.commands.DATA_ADDTOLIST = "masukkan %1 ke %2";
locale.commands.DATA_ITEMOFLIST = "item %1 dari %2";
locale.commands.DATA_DELETEALLOFLIST = "hapus semua %1";
locale.commands.LOOKS_SAYFORSECS = "katakan %1 selama %2 detik";
locale.commands.LOOKS_THINKFORSECS = "pikirkan %1 selama %2 detik";
locale.aliases = Object.assign({}, locale.aliases || {}, {
  "jika %1": "CONTROL_IF",
  "jika tidak": "CONTROL_ELSE",
  "selamanya": "CONTROL_FOREVER",
  "ulangi %1 kali": "CONTROL_REPEAT",
  "ubah %1 sebesar %2": "DATA_CHANGEVARIABLEBY",
  "tambahkan %1 ke %2": "DATA_ADDTOLIST",
  "benda %1 dari %2": "DATA_ITEMOFLIST",
  "hapus semua dari %1": "DATA_DELETEALLOFLIST",
});
try {
  scratchblocks.loadLanguages({ id: locale });
} catch (error) {
  console.error("[scratch-blocks] Failed to load Indonesian locale; Indonesian fences will fall back to English.", error);
}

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

/** Remove shared leading indentation so an indented hat/top-level line still parses. */
function dedent(script) {
  const lines = script.replace(/\t/g, "  ").split("\n");
  const indents = lines.filter((line) => line.trim()).map((line) => /^ */.exec(line)[0].length);
  const min = indents.length ? Math.min(...indents) : 0;
  return min > 0 ? lines.map((line) => line.slice(Math.min(min, line.length - line.trimStart().length))).join("\n") : lines.join("\n");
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

/** A literal name: `[...]` contents stay byte-for-byte unchanged. */
function literalName(raw) {
  const text = raw.trim();
  if (text.startsWith("[") && text.endsWith("]")) return text;
  const str = unwrapString(text);
  if (str !== null) return `[${str}]`;
  return `[${text}]`;
}

/** A menu name from a dialect token that may be wrapped in ( ) or [ ]. */
function menuName(raw) {
  let text = raw.trim();
  if (text.startsWith("(") && text.endsWith(")")) text = text.slice(1, -1).trim();
  if (text.startsWith("[") && text.endsWith("]")) return text;
  const str = unwrapString(text);
  if (str !== null) return `[${str}]`;
  return `[${text}]`;
}

/** List menus need the ` v` dropdown marker so scratchblocks reads them as lists. */
function listName(raw) {
  const name = menuName(raw);
  return / v]$/.test(name) ? name : `${name.slice(0, -1)} v]`;
}

/* ------------------------------- English ---------------------------------- */

const REPORTERS_EN = ["join ", "pick random ", "length of ", "rounded ", "not ", "letter "];

function fmtInputEn(raw) {
  const text = raw.trim();
  if (!text) return "()";
  const str = unwrapString(text);
  if (str !== null) return `[${str}]`;
  if (text.startsWith("[") && text.endsWith("]")) return text;
  if (text.startsWith("<") && text.endsWith(">")) return fmtCondEn(text);
  if (/^-?\d+(?:\.\d+)?$/.test(text)) return `(${text})`;
  if (text.startsWith("(") && text.endsWith(")")) {
    const inner = text.slice(1, -1).trim();
    if (inner.startsWith("item ")) {
      const pair = splitOnce(inner.slice(5), " of ");
      if (pair) return `(item ${fmtInputEn(pair[0])} of ${listName(pair[1])})`;
    }
    if (inner.startsWith("letter ")) {
      const pair = splitOnce(inner.slice(7), " of ");
      if (pair) return `(letter ${fmtInputEn(pair[0])} of ${fmtInputEn(pair[1])})`;
    }
    if (inner.startsWith("length of ")) {
      return `(length of ${fmtInputEn(inner.slice(10))})`;
    }
    for (const prefix of REPORTERS_EN) {
      if (inner.startsWith(prefix)) {
        const rest = inner.slice(prefix.length).trim();
        if (prefix === "pick random ") {
          const pair = splitOnce(rest, " to ") || splitOnce(rest, " sampai ");
          const args = pair ? [fmtInputEn(pair[0]), fmtInputEn(pair[1])] : splitTop(rest).map(fmtInputEn);
          return `(pick random ${args[0]} to ${args[1]})`;
        }
        const args = splitTop(rest).map(fmtInputEn);
        return `(${prefix.trim()} ${args.join(" ")})`;
      }
    }
    // Property of sprite: ([x position] of [Sprite1]) / (x position) of [Sprite1]
    if (!inner.startsWith("(")) {
      const ofPair = splitOnce(inner, " of ");
      if (ofPair) return `(${menuName(ofPair[0])} of ${menuName(ofPair[1])})`;
    }
    for (const op of [" + ", " - ", " * ", " / ", " mod ", " > ", " < ", " = "]) {
      const pair = splitOnce(inner, op);
      if (pair) return `(${fmtInputEn(pair[0])} ${op.trim()} ${fmtInputEn(pair[1])})`;
    }
    const parts = splitTop(inner);
    if (parts.length >= 2) return `(${parts[0]} ${parts.slice(1).map(fmtInputEn).join(" ")})`;
    return `(${inner})`;
  }
  // Bare reporters without outer parentheses: item 1 of [List], length of [X], join "a" (b).
  {
    const pair = splitOnce(text, " of ");
    if (pair) {
      if (/^item\s+/i.test(pair[0])) return `(item ${fmtInputEn(pair[0].replace(/^item\s+/i, ""))} of ${listName(pair[1])})`;
      if (/^letter\s+/i.test(pair[0])) return `(letter ${fmtInputEn(pair[0].replace(/^letter\s+/i, ""))} of ${fmtInputEn(pair[1])})`;
    }
  }
  if (/^length of\s+/i.test(text)) return `(length of ${fmtInputEn(text.replace(/^length of\s+/i, ""))})`;
  for (const prefix of REPORTERS_EN) {
    if (text.toLowerCase().startsWith(prefix)) {
      const rest = text.slice(prefix.length).trim();
      if (prefix === "pick random ") {
        const pair = splitOnce(rest, " to ") || splitOnce(rest, " sampai ");
        const args = pair ? [fmtInputEn(pair[0]), fmtInputEn(pair[1])] : splitTop(rest).map(fmtInputEn);
        return `(pick random ${args[0]} to ${args[1]})`;
      }
      const args = splitTop(rest).map(fmtInputEn);
      return `(${prefix.trim()} ${args.join(" ")})`;
    }
  }
  // Property of sprite written as (x position) of (Sprite1).
  {
    const ofPair = splitOnce(text, " of ");
    if (ofPair) return `(${menuName(ofPair[0])} of ${menuName(ofPair[1])})`;
  }
  // Bare variable / expression name.
  return `(${text})`;
}

function fmtCondEn(raw) {
  let text = raw.trim();
  if (text.startsWith("<") && text.endsWith(">")) text = text.slice(1, -1).trim();
  if (/^not\s+/i.test(text)) return `<not ${fmtCondEn(text.slice(3).trim())}>`;
  {
    const contains = splitOnce(text, " contains ");
    if (contains) {
      const rhs = contains[1].trim().replace(/\?$/, "").trim();
      return `<${listName(contains[0])} contains ${fmtInputEn(rhs)}?>`;
    }
  }
  for (const logical of [" and ", " or "]) {
    const pair = splitOnce(text, logical);
    if (pair) return `<${fmtCondEn(pair[0])}${logical}${fmtCondEn(pair[1])}>`;
  }
  for (const op of [" >= ", " <= ", " > ", " < ", " = ", ">=", "<=", ">", "<", "="]) {
    const pair = splitOnce(text, op);
    if (pair) return `<${fmtInputEn(pair[0])} ${op.trim()} ${fmtInputEn(pair[1])}>`;
  }
  return `<${fmtInputEn(text)}>`;
}

function normaliseEnglish(script) {
  const out = [];
  for (const original of dedent(script).split("\n")) {
    const match = /^(\s*)(.*)$/.exec(original);
    const indent = match[1];
    let line = match[2].trim();
    if (!line || line.startsWith("//") || line.startsWith("#")) { out.push(original); continue; }
    if (/^end$/i.test(line)) continue;
    let m;
    if (/^when\s+(?:@greenFlag|(?:green\s+)?(?:flag|⚑))\s+clicked$/i.test(line)) line = "when green flag clicked";
    else if ((m = /^when\s+(?:I|i)\s+receive\s+(.+)$/.exec(line))) line = `when I receive ${literalName(m[1])}`;
    else if (/^forever$/i.test(line)) line = "forever";
    else if (/^else$/i.test(line)) line = "else";
    else if ((m = /^repeat until\s+(.+)$/i.exec(line))) {
      line = `repeat until ${fmtCondEn(m[1])}`;
    } else if ((m = /^repeat\s+(.+?)(?:\s+times)?$/i.exec(line))) {
      line = `repeat ${fmtInputEn(m[1])}`;
    } else if ((m = /^if\s+(.+?)(?:\s+then)?$/i.exec(line))) {
      line = `if ${fmtCondEn(m[1])} then`;
    } else if ((m = /^wait until\s+(.+)$/i.exec(line))) {
      line = `wait until ${fmtCondEn(m[1])}`;
    } else if ((m = /^wait\s+(.+?)\s*(?:seconds|secs|dtk|detik)$/i.exec(line))) {
      line = `wait ${fmtInputEn(m[1])} seconds`;
    } else if ((m = /^define\s+(.+)$/i.exec(line))) {
      line = `define ${m[1].trim()}`;
    } else if ((m = /^create clone of\s+(.+)$/i.exec(line))) {
      line = `create clone of ${literalName(m[1])}`;
    } else if ((m = /^(say|think)\s+(.+?)\s+for\s+(.+?)\s*(?:seconds|secs|dtk|detik)$/i.exec(line))) {
      line = `${m[1].toLowerCase()} ${fmtInputEn(m[2])} for ${fmtInputEn(m[3])} seconds`;
    } else if ((m = /^(say|think)\s+(.+)$/i.exec(line))) {
      line = `${m[1].toLowerCase()} ${fmtInputEn(m[2])}`;
    } else if ((m = /^(show|hide)\s+variable\s+(.+)$/i.exec(line))) {
      line = `${m[1].toLowerCase()} variable ${literalName(m[2])}`;
    } else if (/^(show|hide)$/i.test(line)) line = line.toLowerCase();
    else if ((m = /^switch costume to\s+(.+)$/i.exec(line))) {
      line = `switch costume to ${literalName(m[1])}`;
    } else if (/^next costume$/i.test(line)) line = "next costume";
    else if ((m = /^set size to\s+(.+?)\s*%?$/i.exec(line))) {
      line = `set size to ${fmtInputEn(m[1])} %`;
    } else if ((m = /^change size by\s+(.+)$/i.exec(line))) {
      line = `change size by ${fmtInputEn(m[1])}`;
    } else if ((m = /^move\s+(.+?)\s+steps$/i.exec(line))) {
      line = `move ${fmtInputEn(m[1])} steps`;
    } else if ((m = /^turn\s+(right|left)\s+(.+?)\s+degrees$/i.exec(line))) {
      line = `turn ${m[1].toLowerCase() === "right" ? "@turnRight" : "@turnLeft"} ${fmtInputEn(m[2])} degrees`;
    } else if ((m = /^turn\s+(@turnRight|@turnLeft)\s+(.+?)\s+degrees$/i.exec(line))) {
      line = `turn ${m[1]} ${fmtInputEn(m[2])} degrees`;
    } else if ((m = /^point in direction\s+(.+)$/i.exec(line))) {
      line = `point in direction ${fmtInputEn(m[1])}`;
    } else if ((m = /^go to x:\s*(.+?)\s+y:\s*(.+)$/i.exec(line))) {
      line = `go to x: ${fmtInputEn(m[1])} y: ${fmtInputEn(m[2])}`;
    } else if ((m = /^glide\s+(.+?)\s+(?:secs|seconds)\s+to x:\s*(.+?)\s+y:\s*(.+)$/i.exec(line))) {
      line = `glide ${fmtInputEn(m[1])} secs to x: ${fmtInputEn(m[2])} y: ${fmtInputEn(m[3])}`;
    } else if ((m = /^(set|change)\s+([xy])\s+(to|by)\s+(.+)$/i.exec(line))) {
      line = `${m[1].toLowerCase()} ${m[2].toLowerCase()} ${m[3].toLowerCase()} ${fmtInputEn(m[4])}`;
    } else if ((m = /^set\s+(.+?)\s+to\s+(.+)$/i.exec(line))) {
      line = `set ${literalName(m[1])} to ${fmtInputEn(m[2])}`;
    } else if ((m = /^change\s+(.+?)\s+by\s+(.+)$/i.exec(line))) {
      line = `change ${literalName(m[1])} by ${fmtInputEn(m[2])}`;
    } else if ((m = /^ask\s+(.+?)\s+and wait$/i.exec(line))) {
      line = `ask ${fmtInputEn(m[1])} and wait`;
    } else if ((m = /^(?:start|play)\s+sound\s+(.+?)(?:\s+until done)?$/i.exec(line))) {
      line = `start sound ${literalName(m[1])}`;
    } else if (/^stop all sounds$/i.test(line)) line = "stop all sounds";
    else if ((m = /^add\s+(.+?)\s+to\s+(.+)$/i.exec(line))) {
      line = `add ${fmtInputEn(m[1])} to ${literalName(m[2])}`;
    } else if ((m = /^delete all of\s+(.+)$/i.exec(line))) {
      line = `delete all of ${literalName(m[1])}`;
    } else if ((m = /^delete\s+(.+?)\s+of\s+(.+)$/i.exec(line))) {
      line = `delete ${fmtInputEn(m[1])} of ${literalName(m[2])}`;
    } else if ((m = /^broadcast\s+(.+?)(\s+and wait)?$/i.exec(line))) {
      line = `broadcast ${literalName(m[1])}${m[2] ? " and wait" : ""}`;
    }
    out.push(indent + line);
  }
  return out.join("\n");
}

/* ------------------------------ Indonesian -------------------------------- */

const REPORTERS_ID = [
  ["gabungkan ", 2],
  ["pilih acak ", 2],
  ["panjang dari ", 1],
  ["bulatkan ", 1],
];

function fmtInputId(raw) {
  const text = raw.trim();
  if (!text) return "()";
  const str = unwrapString(text);
  if (str !== null) return `[${str}]`;
  if (text.startsWith("[") && text.endsWith("]")) return text;
  if (text.startsWith("<") && text.endsWith(">")) return fmtCondId(text);
  if (/^-?\d+(?:\.\d+)?$/.test(text)) return `(${text})`;

  if (text.startsWith("(") && text.endsWith(")")) {
    const inner = text.slice(1, -1).trim();
    if (inner.startsWith("item ")) {
      const pair = splitOnce(inner.slice(5), " dari ");
      if (pair) return `(item ${fmtInputId(pair[0])} dari ${listName(pair[1])})`;
    }
    if (inner.startsWith("panjang dari ")) {
      return `(panjang dari ${fmtInputId(inner.slice(13))})`;
    }
    for (const [prefix] of REPORTERS_ID) {
      if (inner.startsWith(prefix)) {
        const rest = inner.slice(prefix.length).trim();
        if (prefix === "pilih acak ") {
          let restTrim = rest;
          if (restTrim.startsWith("dari ")) restTrim = restTrim.slice(5).trim();
          const pair = splitOnce(restTrim, " sampai ") || splitOnce(restTrim, " hingga ") || splitOnce(restTrim, " to ");
          const args = pair ? [fmtInputId(pair[0]), fmtInputId(pair[1])] : splitTop(restTrim).map(fmtInputId);
          return `(pilih acak dari ${args[0]} hingga ${args[1]})`;
        }
        const args = splitTop(rest).map(fmtInputId);
        return `(${prefix.trim()} ${args.join(" ")})`;
      }
    }
    if (!inner.startsWith("(")) {
      const ofPair = splitOnce(inner, " dari ");
      if (ofPair) return `(${menuName(ofPair[0])} dari ${menuName(ofPair[1])})`;
    }
    for (const op of [" + ", " - ", " * ", " / ", " mod "]) {
      const pair = splitOnce(inner, op);
      if (pair) return `(${fmtInputId(pair[0])} ${op.trim()} ${fmtInputId(pair[1])})`;
    }
    const parts = splitTop(inner);
    if (parts.length >= 2) return `(${parts[0]} ${parts.slice(1).map(fmtInputId).join(" ")})`;
    return `(${inner})`;
  }
  {
    const pair = splitOnce(text, " dari ");
    if (pair && /^item\s+/i.test(pair[0])) {
      return `(item ${fmtInputId(pair[0].replace(/^item\s+/i, ""))} dari ${listName(pair[1])})`;
    }
  }
  for (const [prefix] of REPORTERS_ID) {
    if (text.startsWith(prefix)) {
      const rest = text.slice(prefix.length).trim();
      if (prefix === "pilih acak ") {
        let restTrim = rest;
        if (restTrim.startsWith("dari ")) restTrim = restTrim.slice(5).trim();
        const pair = splitOnce(restTrim, " sampai ") || splitOnce(restTrim, " hingga ") || splitOnce(restTrim, " to ");
        const args = pair ? [fmtInputId(pair[0]), fmtInputId(pair[1])] : splitTop(restTrim).map(fmtInputId);
        return `(pilih acak dari ${args[0]} hingga ${args[1]})`;
      }
      const args = splitTop(rest).map(fmtInputId);
      return `(${prefix.trim()} ${args.join(" ")})`;
    }
  }
  {
    const ofPair = splitOnce(text, " dari ");
    if (ofPair) return `(${menuName(ofPair[0])} dari ${menuName(ofPair[1])})`;
  }
  return `(${text})`;
}

function fmtCondId(raw) {
  let text = raw.trim();
  if (text.startsWith("<") && text.endsWith(">")) text = text.slice(1, -1).trim();
  if (/^tidak\s+/i.test(text)) return `<tidak ${fmtCondId(text.slice(5).trim())}>`;
  {
    const contains = splitOnce(text, " berisi ");
    if (contains) {
      const rhs = contains[1].trim().replace(/\?$/, "").trim();
      return `<${listName(contains[0])} berisi ${fmtInputId(rhs)}?>`;
    }
  }
  for (const logical of [" dan ", " atau "]) {
    const pair = splitOnce(text, logical);
    if (pair) return `<${fmtCondId(pair[0])}${logical}${fmtCondId(pair[1])}>`;
  }
  for (const op of [" >= ", " <= ", " > ", " < ", " = ", ">=", "<=", ">", "<", "="]) {
    const pair = splitOnce(text, op);
    if (pair) return `<${fmtInputId(pair[0])} ${op.trim()} ${fmtInputId(pair[1])}>`;
  }
  return `<${fmtInputId(text)}>`;
}

function normaliseIndonesian(script) {
  const out = [];
  for (const original of dedent(script).split("\n")) {
    const match = /^(\s*)(.*)$/.exec(original);
    const indent = match[1];
    let line = match[2].trim();
    if (!line || line.startsWith("//") || line.startsWith("#")) { out.push(original); continue; }
    if (/^(selesai|end)$/i.test(line)) continue;
    let m;
    if (/^(selain itu|else)$/i.test(line)) line = "selain itu";
    else if (/^(selalu|forever)$/i.test(line)) line = "selalu";
    else if (/^ketika bendera hijau diklik$/i.test(line)) line = "ketika bendera hijau diklik";
    else if ((m = /^ketika\s+(?:aku\s+)?menerima\s+(.+)$/i.exec(line))) {
      line = `ketika aku menerima ${literalName(m[1])}`;
    } else if ((m = /^ulangi sampai\s+(.+)$/i.exec(line))) {
      line = `ulangi sampai ${fmtCondId(m[1])}`;
    } else if ((m = /^ulangi\s+(.+?)(?:\s+kali)?$/i.exec(line))) {
      line = `ulangi ${fmtInputId(m[1])}`;
    } else if ((m = /^jika\s+(.+?)(?:\s+maka)?$/i.exec(line))) {
      line = `jika ${fmtCondId(m[1])}`;
    } else if ((m = /^(katakan|pikirkan|berpikir)\s+(.+?)\s+selama\s+(.+?)\s*(?:dtk|detik)$/i.exec(line))) {
      const verb = m[1].toLowerCase() === "berpikir" ? "pikirkan" : m[1].toLowerCase();
      line = `${verb} ${fmtInputId(m[2])} selama ${fmtInputId(m[3])} detik`;
    } else if ((m = /^(katakan|pikirkan|berpikir)\s+(.+)$/i.exec(line))) {
      const verb = m[1].toLowerCase() === "berpikir" ? "pikirkan" : m[1].toLowerCase();
      line = `${verb} ${fmtInputId(m[2])}`;
    } else if ((m = /^(atur|ubah)\s+([xy])\s+(ke|sebesar|oleh)\s+(.+)$/i.exec(line))) {
      const prep = m[1].toLowerCase() === "atur" ? "ke" : "sebesar";
      line = `${m[1].toLowerCase()} ${m[2].toLowerCase()} ${prep} ${fmtInputId(m[4])}`;
    } else if ((m = /^atur\s+(.+?)\s+ke\s+(.+)$/i.exec(line))) {
      line = `atur ${literalName(m[1])} ke ${fmtInputId(m[2])}`;
    } else if ((m = /^ubah\s+(.+?)\s+(?:oleh|sebesar)\s+(.+)$/i.exec(line))) {
      line = `ubah ${literalName(m[1])} oleh ${fmtInputId(m[2])}`;
    } else if ((m = /^tunggu sampai\s+(.+)$/i.exec(line))) {
      line = `tunggu sampai ${fmtCondId(m[1])}`;
    } else if ((m = /^tunggu\s+(.+?)\s*(?:dtk|detik)$/i.exec(line))) {
      line = `tunggu ${fmtInputId(m[1])} detik`;
    } else if ((m = /^tanya\s+(.+?)\s+dan tunggu$/i.exec(line))) {
      line = `tanya ${fmtInputId(m[1])} dan tunggu`;
    } else if ((m = /^(?:masukkan|tambahkan)\s+(.+?)\s+ke\s+(.+)$/i.exec(line))) {
      line = `masukkan ${fmtInputId(m[1])} ke ${literalName(m[2])}`;
    } else if ((m = /^hapus semua\s+(.+)$/i.exec(line))) {
      line = `hapus semua ${literalName(m[1])}`;
    } else if ((m = /^hapus\s+(.+?)\s+dari\s+(.+)$/i.exec(line))) {
      line = `hapus ${fmtInputId(m[1])} dari ${literalName(m[2])}`;
    } else if ((m = /^buat clone dari\s+(.+)$/i.exec(line))) {
      line = `buat clone dari ${literalName(m[1])}`;
    } else if ((m = /^(?:siarkan|broadcast)\s+(.+)$/i.exec(line))) {
      line = `siarkan ${literalName(m[1])}`;
    } else if ((m = /^gerak\s+(.+?)\s+langkah$/i.exec(line))) {
      line = `gerak ${fmtInputId(m[1])} langkah`;
    } else if ((m = /^putar ke (kanan|kiri)\s+(.+?)\s+derajat$/i.exec(line))) {
      const turn = m[1].toLowerCase() === "kanan" ? "@turnRight" : "@turnLeft";
      line = `putar ${turn} ${fmtInputId(m[2])} derajat`;
    } else if ((m = /^pergi ke x:\s*(.+?)\s+y:\s*(.+)$/i.exec(line))) {
      line = `pergi ke x: ${fmtInputId(m[1])} y: ${fmtInputId(m[2])}`;
    }
    out.push(indent + line);
  }
  return out.join("\n");
}

function looksIndonesian(script) {
  return /(?:^|\n)\s*(?:ketika|selain itu|ulangi|jika|katakan|pikirkan|berpikir|atur|ubah|gerak|putar|tunggu|selalu|pergi ke|tampilkan|sembunyikan|ganti kostum|kostum berikutnya|tanya|masukkan|tambahkan|hapus|buat clone|siarkan|mainkan suara|hentikan)\b/i.test(script);
}

function hasObsolete(node, seen = new Set()) {
  if (!node || typeof node !== "object" || seen.has(node)) return false;
  seen.add(node);
  if (Array.isArray(node)) return node.some((item) => hasObsolete(item, seen));
  if (node.info && node.info.category === "obsolete") return true;
  for (const key of Object.keys(node)) {
    if (key === "parent" || key === "info" || key === "language") continue;
    if (hasObsolete(node[key], seen)) return true;
  }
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
    const normalised = looksIndonesian(script) ? normaliseIndonesian(script) : normaliseEnglish(script);
    const parsed = scratchblocks.parse(normalised, { languages: ["en", "id"] });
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
