/* ============================================================
   Markdown for the Daybook editor. Pure text in, text out: no DOM, no storage
   - parse(text)     Markdown -> { html, hits }. All text is escaped; hits counts the
                     pieces of Markdown found, so 0 means it was just plain text
   - toHtml(text)    the same, only the HTML
   - fromHtml(html)  the sanitizer's HTML -> Markdown
   - tidy(html, {paste})  one clean spelling of the sanitizer's HTML
   - format(html)    converts Markdown typed into an entry, keeping its formatting
   - formatText(html)  "Format text": the same, plus lists typed with other dashes,
                     extra blank lines and spaces at the ends of lines
   - exportFile(entry, category)  the name and text of an entry's .md file
   - importFile(name, text)  the parts of an entry, read from a .md or .txt file

   It only knows the tags the sanitizer allows, never writes attributes, and its
   HTML still goes through the sanitizer before it is shown or saved.
   # is h2, ## is h3, ### and deeper are h4. A new line stays a new line.
   Underline has no Markdown, so it is written as <u>text</u>.
   ============================================================ */
(function (root) {
  "use strict";
  const ENT = { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\u00a0": "&nbsp;" };
  const esc = (s) => s.replace(/[&<>\u00a0]/g, (c) => ENT[c]);
  const lines = (s) => String(s == null ? "" : s).replace(/[\u0000-\u0002]/g, "").replace(/\r\n?|[\u2028\u2029]/g, "\n").split("\n");

  // ---------- characters ----------
  const isWord = (c) => /[\p{L}\p{N}\p{M}]/u.test(c), isSpace = (c) => !c || /\s/.test(c), isPunct = (c) => /[\p{P}\p{S}]/u.test(c), isDigit = (c) => /\d/.test(c);
  const after = (s, i) => (i < s.length ? String.fromCodePoint(s.codePointAt(i)) : "");
  const before = (s, i) => (i <= 0 ? "" : i > 1 && /[\udc00-\udfff]/.test(s[i - 1]) ? s.slice(i - 2, i) : s[i - 1]);
  const ESCAPABLE = /[!-/:-@[-`{-~\u2022]/;
  const LINK = /https?:\/\/[^\s<>*~`\\|"]+/y; // a web address is kept as it is
  function addressAt(s, i) {
    LINK.lastIndex = i;
    const m = LINK.exec(s);
    return m ? m[0].replace(/_+$/, "") : "";
  }
  // Only addresses that are safe and make sense outside their page are worth showing
  function showAddress(href) {
    const h = String(href || "").replace(/[\u0000-\u0020]/g, "");
    return /^https?:\/\/./i.test(h) ? h : /^(mailto|tel):./i.test(h) ? h.replace(/^\w+:/, "") : "";
  }
  const sameAddress = (text, href) => { const f = (s) => s.trim().replace(/^https?:\/\//i, "").replace(/\/$/, "").toLowerCase(); return f(text) === f(href); };

  // ---------- Markdown inside a line ----------
  // The length of a `code` piece at i, or 0
  function codeEnd(s, i) {
    let n = 1;
    while (s[i + n] === "`") n++;
    for (let j = i + n; (j = s.indexOf("`", j)) >= 0;) {
      let m = 1;
      while (s[j + m] === "`") m++;
      if (m === n) return { n: n, end: j + m };
      j += m;
    }
    return { n: n, end: 0 };
  }
  // Where a bracket or <u> opened just before i is closed, or -1
  function closing(s, i, open, close) {
    let depth = 1;
    while (i < s.length) {
      if (s[i] === "\\") i += 2;
      else if (s[i] === "`") { const c = codeEnd(s, i); i = c.end || i + c.n; }
      else if (s.startsWith(close, i)) { if (!--depth) return i; i += close.length; }
      else if (s.startsWith(open, i)) { depth++; i += open.length; }
      else i++;
    }
    return -1;
  }
  // Can this run of * _ or ~ start or end formatting? Mostly the CommonMark rules, but
  // sums (2*3*4), powers and file patterns are left alone, and **Note:**text works.
  function flank(s, i, n) {
    const ch = s[i], prev = before(s, i), next = after(s, i + n);
    if (ch !== "_" && isWord(prev) && isWord(next)) {
      const lone = (c, further) => isDigit(c) || !isWord(further);
      if ((isDigit(prev) && lone(next, after(s, i + n + next.length))) || (isDigit(next) && (n > 1 || lone(prev, before(s, i - prev.length))))) return {};
    }
    if (prev === "/" && next === ".") return {};
    let open = !isSpace(next), close = !isSpace(prev);
    if (open && isPunct(next) && !isSpace(prev) && !isPunct(prev)) open = n > 1 && /[([{<"'`_*~$#@&\\\u201c\u2018]/.test(next);
    if (ch === "_") { open = open && !isWord(prev); close = close && !isWord(next) && next !== "/" && !(next === "." && isWord(after(s, i + n + 1))); } // __init__.py, and the shrug face
    return { open: open, close: close };
  }
  const DEEP = 30; // nesting past this is not writing, and could overflow. It stays as text.
  function inline(s, ctx) {
    if ((ctx.deep || 0) >= DEEP) return esc(s);
    ctx.deep = (ctx.deep || 0) + 1;
    const out = [], marks = [];
    let text = "";
    const flush = () => { if (text) out.push({ html: esc(text) }); text = ""; };
    const add = (html) => { flush(); out.push({ html: html }); };
    for (let i = 0; i < s.length;) {
      const c = s[i];
      if (c === "\\") {
        if (s[i + 1] === "\n") { i++; continue; } // a line break written as a backslash
        if (s[i + 1] && ESCAPABLE.test(s[i + 1])) { text += s[i + 1]; i += 2; } else { text += c; i++; }
      } else if (c === "`") {
        const e = codeEnd(s, i);
        if (!e.end) { text += s.slice(i, i + e.n); i += e.n; continue; }
        let code = s.slice(i + e.n, e.end - e.n).replace(/\n/g, " ");
        if (/^ .* $/.test(code) && code.trim()) code = code.slice(1, -1);
        add("<code>" + esc(ctx.code ? ctx.code(code) : code) + "</code>"); ctx.hits++;
        i = e.end;
      } else if (c === "<") {
        const end = s.startsWith("<u>", i) ? closing(s, i + 3, "<u>", "</u>") : -1;
        const auto = end < 0 && /^<((?:https?|mailto):[^\s<>]+)>/i.exec(s.slice(i, i + 2100));
        if (end >= 0) { add("<u>" + inline(s.slice(i + 3, end), ctx) + "</u>"); ctx.hits++; i = end + 4; }
        else if (auto) { text += showAddress(auto[1]) || auto[1]; ctx.hits++; i += auto[0].length; }
        else { text += c; i++; }
      } else if (c === "[" || (c === "!" && s[i + 1] === "[")) {
        const at = c === "!" ? i + 2 : i + 1, end = closing(s, at, "[", "]");
        const to = end > 0 && s[end + 1] === "(" && /^\(\s*(?:<([^<>\n]*)>|((?:[^\s()\\]|\\.|\([^\s()]*\))*))(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/.exec(s.slice(end + 1, end + 4100));
        const href = to ? (to[1] != null ? to[1] : to[2].replace(/\\([!-/:-@[-`{-~])/g, "$1")) : "";
        // f[0](x) is not a link
        if (!to || !(c === "!" || /[:/.#]/.test(href))) { text += s.slice(i, at); i = at; continue; }
        ctx.hits++; i = end + 1 + to[0].length;
        if (c === "!") continue; // pictures are left out
        const label = s.slice(at, end), html = inline(label, ctx), addr = showAddress(href);
        if (!html) continue;
        add(html);
        if (addr && !sameAddress(label, addr)) text += " (" + addr + ")";
      } else if (c === "*" || c === "_" || c === "~") {
        let n = 1;
        while (s[i + n] === c) n++;
        const f = c === "~" && n !== 2 ? {} : flank(s, i, n);
        if (f.open || f.close) { flush(); const m = { ch: c, n: n, size: n, open: f.open, close: f.close, pre: "", post: "" }; out.push(m); marks.push(m); }
        else text += s.slice(i, i + n);
        i += n;
      } else {
        const url = c === "h" ? addressAt(s, i) : "";
        if (url) { text += url; i += url.length; } else { text += c; i++; }
      }
    }
    flush();
    // Pair the marks up, as CommonMark does
    const floor = {};
    for (let k = 0; k < marks.length; k++) {
      const end = marks[k];
      while (end.close && end.n) {
        const key = end.ch + end.open + (end.size % 3);
        let j = k - 1;
        for (; j >= (floor[key] || 0); j--) {
          const m = marks[j];
          if (m.ch === end.ch && m.open && m.n && !((m.close || end.open) && (m.size + end.size) % 3 === 0 && (m.size % 3 || end.size % 3))) break;
        }
        if (j < (floor[key] || 0)) { floor[key] = k; break; }
        const start = marks[j], use = start.n > 1 && end.n > 1 ? 2 : 1, tag = end.ch === "~" ? "s" : use === 2 ? "strong" : "em";
        start.n -= use; end.n -= use;
        start.post = "<" + tag + ">" + start.post; end.pre += "</" + tag + ">";
        for (let x = j + 1; x < k; x++) marks[x].open = marks[x].close = false;
        ctx.hits++;
      }
    }
    ctx.deep--;
    return out.map((o) => (o.ch ? o.pre + o.ch.repeat(o.n) + o.post : o.html)).join("");
  }
  // The lines of one paragraph. A lone backslash is an empty line.
  function paragraph(list, ctx) {
    const s = list.map((l) => { l = l.replace(/[ \t]+$/, ""); if (!ctx.keepIndent) l = l.replace(/^[ \t]+/, ""); return l === "\\" ? "" : l; }).join("\n");
    return inline(s, ctx).replace(/\n/g, "<br>") + (!s || s.endsWith("\n") ? "<br>" : "");
  }

  // ---------- Markdown blocks ----------
  const blank = (l) => l === undefined || !/\S/.test(l);
  const HEADING = /^[ \t\u00a0]{0,3}(#{1,6})(?:[ \t]+|\u00a0)([^ \t].*)$/;
  const RULE = /^[ \t\u00a0]*([-*_])(?:[ \t]*\1){2,}[ \t\u00a0]*$/;
  const FENCE = /^([ \t\u00a0]*)(`{3,}|~{3,})([^`]*)$/;
  const QUOTE = /^[ \t\u00a0]*>(?=[\s>]|$|[\p{L}*_`"'#])/u; // not >5 or >:(
  const TABLE = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
  const ITEM = /^([ \t\u00a0]*)(?:([-*+])|([\u2022\u25e6\u25aa\u2023])|(\d{1,9})([.)]))([ \t]+|\u00a0)?(.*)$/;
  const width = (ws) => { let n = 0; for (const c of ws) n += c === "\t" ? 4 - (n % 4) : 1; return n; };
  // A phone or browser may indent a list with hard spaces. In front of ordinary text they are text.
  const lead = (l) => (/^[ \t\u00a0]*(?:[-*+](?=\s|$)|[\u2022\u25e6\u25aa\u2023>]|\d{1,9}[.)]|`{3}|~{3})/.test(l) ? /^[ \t\u00a0]*/ : /^[ \t]*/).exec(l)[0];
  const indentOf = (l) => width(lead(l));
  const dedent = (l, n) => {
    let i = 0, w = 0;
    while (w < n && /[ \t\u00a0]/.test(l[i] || "")) w += l[i++] === "\t" ? 4 - (w % 4) : 1;
    return " ".repeat(Math.max(0, w - n)) + l.slice(i);
  };
  function item(l) {
    const m = blank(l) || RULE.test(l) ? null : ITEM.exec(l);
    if (!m || (!m[3] && !m[6] && m[7])) return null;
    const gap = width(m[6] || ""), ind = width(m[1]), mark = m[2] || m[3] || m[4] + m[5];
    return { ind: ind, key: m[2] || m[3] || m[5], num: m[4] ? Number(m[4]) : 0, text: m[7], empty: !m[7], at: ind + mark.length + (gap > 4 || !m[7] ? 1 : gap) };
  }
  // A numbered list has to start at 1: entries can't store another first number, so
  // "3. Third" or "2019. What a year" stay as they were typed.
  function startsList(all, i) {
    const it = item(all[i]);
    if (!it || it.num > 1 || (it.num === 0 && /[.)]/.test(it.key))) return null;
    if (it.empty) { const next = item(all[i + 1]); if (!next || (next.key !== it.key && next.ind < it.ind + 2)) return null; }
    return it;
  }
  function fenceEnd(all, i, first) {
    const m = FENCE.exec(first === undefined ? all[i] : first);
    if (m) for (let j = i + 1; j < all.length; j++) { const e = all[j].trim(); if (e.length >= m[2].length && e === m[2][0].repeat(e.length)) return j; }
    return -1;
  }
  function cells(row) {
    const out = [""], r = row.trim().replace(/^\|/, "");
    for (let i = 0; i < r.length; i++) {
      if (r[i] === "\\" && r[i + 1]) out[out.length - 1] += r[i + 1] === "|" ? r[++i] : r[i] + r[++i];
      else if (r[i] === "|") out.push("");
      else out[out.length - 1] += r[i];
    }
    if (out.length > 1 && !out[out.length - 1].trim()) out.pop();
    return out.map((c) => c.replace(/<br\s*\/?>/gi, " ").trim());
  }
  const isTable = (all, i) => /\|/.test(all[i]) && i + 1 < all.length && /\|/.test(all[i + 1]) && TABLE.test(all[i + 1]) && cells(all[i]).length === cells(all[i + 1]).length;
  const startsQuote = (l) => QUOTE.test(l) && /[^\s>]/.test(l);
  const startsBlock = (all, i) => HEADING.test(all[i]) || RULE.test(all[i]) || startsQuote(all[i]) || !!startsList(all, i) || fenceEnd(all, i) > 0 || isTable(all, i);

  const preHtml = (text) => "<pre>" + (text[0] === "\n" ? "<br>" + esc(text.slice(1)) : esc(text)) + "</pre>"; // HTML skips a new line at the start
  const EMPTY = { t: "p", h: "<br>", empty: true };
  const wrap = (b) => (b.t === "p" ? "<p>" + b.h + "</p>" : b.h);
  const join = (blocks) => blocks.map(wrap).join("");
  // One paragraph in a list item needs no <p>
  function itemHtml(blocks) {
    const plain = blocks.length && blocks[0].t === "p" && blocks.filter((b) => b.t === "p").length === 1;
    return "<li>" + (!blocks.length ? "<br>" : plain ? blocks[0].h + join(blocks.slice(1)) : join(blocks)) + "</li>";
  }
  function list(all, i, ctx) {
    const first = item(all[i]), numbered = /[.)]/.test(first.key), items = [];
    let last = 0, next = i;
    for (;;) {
      const it = item(all[next]);
      if (!it || it.key !== first.key || (items.length && (it.ind > first.ind + 1 || (numbered && it.num !== last + 1 && it.num !== last)))) break;
      last = it.num;
      // Everything indented under the item belongs to it
      const own = [];
      let j = next + 1, gap = 0;
      for (const end = fenceEnd(all, next, it.text); j <= end;) own.push(all[j++]); // "- ```" opens a code block
      while (j < all.length) {
        if (blank(all[j])) { gap++; j++; continue; }
        if (indentOf(all[j]) < first.ind + 2) break;
        for (; gap; gap--) own.push(all[j - gap]);
        const end = Math.max(j, fenceEnd(all, j));
        while (j <= end) own.push(all[j++]);
      }
      const child = own.find((l) => !blank(l)), cut = child ? Math.min(indentOf(child), it.at) : 0;
      items.push(itemHtml(blocks([it.text].concat(own.map((l) => dedent(l, cut))), ctx)));
      ctx.hits++;
      i = j - gap; // blank lines after the last item are not part of the list
      next = j;
    }
    const tag = numbered ? "ol" : "ul";
    return { block: { t: tag, h: "<" + tag + ">" + items.join("") + "</" + tag + ">" }, next: i };
  }
  function blocks(all, ctx) {
    if ((ctx.deep || 0) >= DEEP) return [{ t: "p", h: all.map(esc).join("<br>") }];
    ctx.deep = (ctx.deep || 0) + 1;
    const out = [];
    let gap = 0;
    const add = (b) => {
      // One blank line only separates. Every two more are an empty paragraph.
      if (out.length) for (let n = Math.floor((gap - 1) / 2); n > 0; n--) out.push(EMPTY);
      gap = 0; out.push(b);
    };
    for (let i = 0; i < all.length;) {
      const l = all[i];
      let m, end;
      if (blank(l)) { gap++; i++; }
      else if ((end = fenceEnd(all, i)) > 0) {
        const ind = indentOf(l), code = all.slice(i + 1, end).map((x) => dedent(x, Math.min(ind, indentOf(x)))).join("\n");
        if (code) add({ t: "pre", h: preHtml(ctx.code ? ctx.code(code) : code) });
        ctx.hits++; i = end + 1;
      } else if ((m = HEADING.exec(l))) {
        const tag = "h" + Math.min(4, m[1].length + 1), text = m[2].replace(/[ \t]+#+[ \t]*$/, "").replace(/[ \t]+$/, "");
        const h = inline(text, ctx);
        if (h) add({ t: tag, h: "<" + tag + ">" + h + "</" + tag + ">" });
        ctx.hits++; i++;
      } else if (RULE.test(l)) { add({ t: "hr", h: "<hr>" }); ctx.hits++; i++; }
      else if (startsQuote(l)) {
        const own = [];
        while (i < all.length && QUOTE.test(all[i])) own.push(all[i++].replace(/^[ \t\u00a0]*>[ \t\u00a0]?/, ""));
        add({ t: "quote", h: "<blockquote>" + join(blocks(own, ctx)) + "</blockquote>" });
        ctx.hits++;
      } else if (startsList(all, i)) { const r = list(all, i, ctx); add(r.block); i = r.next; }
      else if (isTable(all, i)) {
        const rows = [cells(l)];
        for (i += 2; i < all.length && !blank(all[i]) && /\|/.test(all[i]); i++) rows.push(cells(all[i]));
        add({ t: "p", h: rows.map((r) => r.map((c) => inline(c, ctx)).join(" | ")).join("<br>") });
        ctx.hits++;
      } else {
        const own = [l];
        for (i++; i < all.length && !blank(all[i]) && !startsBlock(all, i); i++) own.push(all[i]);
        add({ t: "p", h: paragraph(own, ctx) });
      }
    }
    ctx.deep--;
    return out;
  }
  function parse(text) {
    const ctx = { hits: 0 }, html = join(blocks(lines(text), ctx));
    return { html: html, hits: ctx.hits };
  }

  // ---------- reading the sanitizer's HTML ----------
  const NAMED = { lt: "<", gt: ">", amp: "&", quot: '"', nbsp: "\u00a0", apos: "'" };
  const decode = (s) => s.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|(lt|gt|amp|quot|nbsp|apos));/gi, (all, d, x, n) => { const code = d ? Number(d) : parseInt(x, 16); return n ? NAMED[n.toLowerCase()] : code <= 0x10ffff ? String.fromCodePoint(code) : all; });
  function tree(html) {
    const top = { tag: "", kids: [] }, open = [top], find = /<!--[\s\S]*?-->|<(\/?)([a-z][a-z0-9]*)[^>]*>|[^<]+|</gi;
    let m;
    while ((m = find.exec(String(html || "")))) {
      const at = open[open.length - 1], tag = (m[2] || "").toLowerCase();
      if (!tag) {
        if (m[0].startsWith("<!--")) continue;
        let text = decode(m[0]).replace(/[\u0000-\u0002]/g, "").replace(/\r\n?/g, "\n");
        if (at.tag === "pre" && !at.kids.length) text = text.replace(/^\n/, "");
        if (text) at.kids.push(text);
      } else if (m[1]) { const i = open.map((n) => n.tag).lastIndexOf(tag); if (i > 0) open.length = i; }
      else { const node = { tag: tag, kids: [] }; at.kids.push(node); if (tag !== "br" && tag !== "hr") open.push(node); }
    }
    return top;
  }
  const isText = (n) => typeof n === "string";
  const textOf = (n) => (isText(n) ? n : n.tag === "br" ? "\n" : n.kids.map(textOf).join(""));
  const serial = (n) => (isText(n) ? esc(n) : n.tag === "br" || n.tag === "hr" ? "<" + n.tag + ">" : n.tag === "pre" ? preHtml(textOf(n)) : "<" + n.tag + ">" + n.kids.map(serial).join("") + "</" + n.tag + ">");
  const BLOCK = /^(p|div|h[2-4]|ul|ol|li|blockquote|pre|hr)$/;
  const hasBlock = (n) => !isText(n) && (BLOCK.test(n.tag) || n.kids.some(hasBlock));
  const MARK = { strong: "strong", b: "strong", em: "em", i: "em", u: "u", s: "s" };
  const LOOSE = { strong: 1, em: 1, s: 1 }; // these can't start or end with a space in Markdown

  // Inline content becomes a flat list of pieces: { t: text, code, m: [marks, outside first] } or { br }
  function pieces(kids, marks) {
    return kids.flatMap((k) => {
      if (isText(k)) return k.split("\n").flatMap((t, i) => (i ? [{ br: 1, m: marks }] : []).concat(t ? [{ t: t, m: marks }] : []));
      if (k.tag === "br") return [{ br: 1, m: marks }];
      if (k.tag === "code") return textOf(k).split("\n").flatMap((t, i) => (i ? [{ br: 1, m: marks }] : []).concat(t ? [{ t: t, code: true, m: marks }] : []));
      const mark = MARK[k.tag];
      return pieces(k.kids, mark && marks.indexOf(mark) < 0 ? marks.concat(mark) : marks);
    });
  }
  // One spelling for everything that looks the same. An empty list means an empty line.
  function neat(list, paste) {
    let bits = list.flatMap((r) => (r.br || r.code ? [r] : r.t.split(/(\s+)/).filter(Boolean).map((t) => ({ t: t, m: r.m, ws: /^\s/.test(t) }))));
    const solid = (r) => r && !r.br && !r.ws;
    bits = bits.map((r, i) => {
      if (solid(r) || !r.m.some((x) => LOOSE[x])) return r;
      let a = i, z = i;
      while (a >= 0 && !solid(bits[a])) a--;
      while (z < bits.length && !solid(bits[z])) z++;
      return Object.assign({}, r, { m: r.m.filter((x) => !LOOSE[x] || (bits[a] && bits[z] && bits[a].m.includes(x) && bits[z].m.includes(x))) });
    });
    const out = [];
    let start = true;
    bits.forEach((r, i) => {
      let t = r.t;
      if (r.ws) {
        let z = i + 1;
        while (bits[z] && bits[z].ws) z++;
        const last = out[out.length - 1];
        if (!bits[z] || bits[z].br) t = start ? "" : t.replace(/[ \t]+$/, "");
        if (paste) { t = t.replace(/[ \t\r\f\v]+/g, " "); if (start || (last && !last.br && !last.code && / $/.test(last.t))) t = t.replace(/^ /, ""); }
        else if (start) t = t.replace(/^[ \t]+/, (s) => "\u00a0".repeat(width(s))); // indented text stays indented
        if (!t) return;
      }
      start = !!r.br;
      const prev = out[out.length - 1];
      // Keep marks that are already open where they are, so nothing is closed and opened again
      const had = prev ? prev.m : [];
      let k = 0;
      while (k < had.length && r.m.includes(had[k])) k++;
      const m = had.slice(0, k).concat(r.m.filter((x) => had.indexOf(x) < 0 || had.indexOf(x) >= k));
      if (prev && !r.br && !prev.br && !!prev.code === !!r.code && prev.m.join() === m.join()) prev.t += t;
      else out.push(r.br ? { br: 1, m: m } : { t: t, code: r.code, m: m });
    });
    const trim = (at) => { while (out.length && out[at()].br) out.splice(at(), 1); };
    if (paste) { trim(() => 0); trim(() => out.length - 1); }
    else if (out.length && out[out.length - 1].br) out.pop(); // the browser's own <br> at the end of a line
    if (out.length && out[out.length - 1].br) out[out.length - 1].m = [];
    return out;
  }
  function openClose(runs, drop, add) {
    let open = [];
    runs.concat([{ m: [], end: 1 }]).forEach((r) => {
      const m = r.m.filter((x) => drop.indexOf(x) < 0);
      let k = 0;
      while (k < open.length && open[k] === m[k]) k++;
      for (let i = open.length - 1; i >= k; i--) add(null, open[i], false);
      for (let i = k; i < m.length; i++) add(null, m[i], true);
      open = m;
      if (!r.end) add(r);
    });
  }
  function runsHtml(runs, drop) {
    let s = "";
    openClose(runs, drop || [], (r, mark, on) => { s += r ? (r.br ? "<br>" : r.code ? "<code>" + esc(r.t) + "</code>" : esc(r.t)) : (on ? "<" : "</") + mark + ">"; });
    return s + (!runs.length || runs[runs.length - 1].br ? "<br>" : "");
  }
  // HTML -> a list of blocks: p (runs), h2-h4 (runs), pre (text), hr, quote (blocks), ul/ol (items)
  function model(kids, marks, paste) {
    const out = [];
    let line = [];
    const para = (runs, bare) => {
      if (!runs.length || (bare && runs.every((r) => !r.br && /^[ \t\r\n]*$/.test(r.t)))) return;
      if (runs.every((r) => r.br || (!r.code && /^\s*$/.test(r.t)))) { for (let n = Math.max(1, runs.filter((r) => r.br).length); n; n--) out.push({ t: "p", runs: [] }); return; }
      out.push({ t: "p", runs: neat(runs, paste) });
    };
    const end = () => { para(line, true); line = []; };
    kids.forEach((k) => {
      if (!hasBlock(k)) { line = line.concat(pieces([k], marks)); return; }
      end();
      const t = k.tag, own = k.kids, inner = () => model(own, marks, paste);
      if (t === "hr") out.push({ t: "hr" });
      else if (t === "pre") { const text = textOf(k).replace(/\n+$/, ""); if (text) out.push({ t: "pre", text: text }); }
      else if (t === "blockquote") { const b = inner(); if (b.length) out.push({ t: "quote", blocks: b }); }
      else if (t === "ul" || t === "ol") {
        const items = [];
        own.forEach((li) => {
          if (isText(li) && !li.trim()) return;
          const b = model(li.tag === "li" ? li.kids : [li], marks, paste);
          // Some editors put a nested list beside its item instead of inside it
          if (li.tag !== "li" && items.length) items[items.length - 1].push(...b); else items.push(b);
        });
        if (items.some((b) => b.length)) out.push({ t: t, items: items });
      } else if (t === "li") {
        const last = out[out.length - 1], b = inner();
        if (last && last.loose) last.items.push(b); else out.push({ t: "ul", items: [b], loose: true });
      } else if (own.some(hasBlock)) out.push(...(MARK[t] && marks.indexOf(MARK[t]) < 0 ? model(own, marks.concat(MARK[t]), paste) : inner()));
      else if (/^h/.test(t)) {
        let part = [];
        const add = () => { const runs = neat(part, paste); if (runs.some((r) => r.t && /\S/.test(r.t))) out.push({ t: t, runs: runs }); part = []; };
        const all = pieces(own, marks);
        all.forEach((r) => { if (r.br) add(); else part.push(r); }); add();
      } else para(pieces(own, marks), false);
    });
    end();
    const bare = (b) => b.t === "p" && !b.runs.length;
    while (out.length && bare(out[0])) out.shift();
    while (out.length && bare(out[out.length - 1])) out.pop();
    return out;
  }
  function modelHtml(list) {
    return list.map((b) => {
      const t = b.t;
      return { t: t, h: b.runs ? (t === "p" ? runsHtml(b.runs) : "<" + t + ">" + runsHtml(b.runs) + "</" + t + ">") : t === "pre" ? preHtml(b.text) : t === "hr" ? "<hr>" :
        t === "quote" ? "<blockquote>" + join(modelHtml(b.blocks)) + "</blockquote>" : "<" + t + ">" + b.items.map((i) => itemHtml(modelHtml(i))).join("") + "</" + t + ">" };
    });
  }
  // paste: spaces and new lines mean what they mean on a web page, and one paragraph
  // comes back without its <p> so it can go in the middle of a sentence
  function tidy(html, opts) {
    const paste = !!(opts && opts.paste), list = model(tree(html).kids, [], paste);
    return paste && list.length === 1 && list[0].t === "p" ? runsHtml(list[0].runs) : join(modelHtml(list));
  }

  // ---------- HTML -> Markdown ----------
  function escapeText(s) {
    let out = "", skip = 0;
    for (let i = 0; i < s.length; i++) {
      const c = s[i], p = s[i - 1] || "", n = s[i + 1] || "";
      if (c === "h" && i >= skip) { const u = addressAt(s, i); if (u) skip = i + u.length; }
      const hit = c === "\\" ? !n || ESCAPABLE.test(n)
        : c === "`" ? true
        : c === "*" ? !(p && n && /\s/.test(p) && /\s/.test(n))
        : c === "_" ? i >= skip && !(p && n && ((isWord(p) && isWord(n)) || (/\s/.test(p) && /\s/.test(n))))
        : c === "~" ? !p || !n || p === "~" || n === "~"
        : c === "]" ? !n || n === "("
        : c === "<" ? !n || /[a-z/!?]/i.test(n)
        : c === "&" ? i >= skip && /^&#?\w+;/.test(s.slice(i, i + 40)) : false;
      out += (hit ? "\\" : "") + c;
    }
    return out;
  }
  function escapeLine(l, prev) {
    const pad = /^[\u00a0 ]*/.exec(l)[0], s = l.slice(pad.length);
    if (/^\d{1,9}[.)](\s|$)/.test(s)) return pad + s.replace(/^(\d+)/, "$1\\");
    return pad + (/^(#{1,6}(\s|$)|[-+](\s|$)|>|=+\s*$)/.test(s) || RULE.test(s) || (/\|/.test(prev || "") && /\|/.test(s) && TABLE.test(s)) ? "\\" : "") + s;
  }
  function runsMd(runs, drop) {
    const parts = [], open = [];
    let has = false; // is there anything on this line yet?
    openClose(runs, drop, (r, mark, on) => {
      const last = r === runs[runs.length - 1];
      if (!r) { const p = { mark: mark, on: on }; if (on) open.push(p); else { const o = open.pop(); o.end = p; p.start = o; } parts.push(p); return; }
      if (r.br) { parts.push({ s: (has ? "  \n" : "\\\n") + (last ? "\\" : "") }); has = false; return; }
      has = true;
      if (!r.code) { parts.push({ s: escapeText(r.t) }); return; }
      const ticks = "`".repeat(Math.max(0, ...(r.t.match(/`+/g) || []).map((x) => x.length)) + 1);
      const pad = /^`|`$/.test(r.t) || (/^ .* $/.test(r.t) && r.t.trim()) ? " " : "";
      parts.push({ s: ticks + pad + r.t + pad + ticks });
    });
    // *text* normally, _text_ where the stars would touch other stars
    const star = (p) => p && (p.mark === "strong" || (p.mark === "em" && p.ch !== "_"));
    parts.forEach((p, i) => {
      if (p.mark !== "em" || !p.on) return;
      const a = parts[i - 1], z = parts[parts.indexOf(p.end) + 1];
      const wordy = (o, last) => !!o && !!o.s && isWord(last ? before(o.s, o.s.length) : after(o.s, 0));
      p.ch = p.end.ch = (star(a) || star(z)) && !wordy(a, true) && !wordy(z, false) ? "_" : "*";
    });
    return parts.map((p) => p.s || (p.mark === "strong" ? "**" : p.mark === "s" ? "~~" : p.mark === "u" ? (p.on ? "<u>" : "</u>") : p.ch)).join("");
  }
  // Markdown can't write every combination (bold ending mid-word next to a bracket, say).
  // If a piece wouldn't read back the same, leave out that formatting, never the text.
  function lineMd(runs, heading) {
    for (const drop of [[], ["em"], ["em", "s"], ["em", "s", "strong"]]) {
      let md = runsMd(runs, drop);
      md = heading ? md.replace(/(^|\s)(#+)$/, "$1\\$2") : md.split("\n").map((l, i, all) => (l === "\\" ? l : escapeLine(l, all[i - 1]))).join("\n");
      if (drop.length === 3 || paragraph(md.split("\n"), { hits: 0 }) === runsHtml(runs, drop)) return md;
    }
  }
  const indent = (s, n) => s.split("\n").map((l, i) => (i && l ? " ".repeat(n) + l : l)).join("\n");
  function blocksMd(list, inItem) {
    let prev = null, other = false, out = "";
    list.forEach((b, i) => {
      const t = b.t;
      let s = "";
      if (t === "p") s = b.runs.length ? lineMd(b.runs) : "";
      else if (b.runs) s = "#".repeat(Number(t[1]) - 1) + " " + lineMd(b.runs, true);
      else if (t === "hr") s = inItem && !i ? "***" : "---";
      else if (t === "pre") { const f = "`".repeat(Math.max(2, ...(b.text.match(/`+/g) || []).map((x) => x.length)) + 1); s = f + "\n" + b.text + "\n" + f; }
      else if (t === "quote") s = blocksMd(b.blocks).split("\n").map((l) => (l ? "> " + l : ">")).join("\n");
      else {
        other = !!prev && prev.t === t && !other; // two lists in a row need different marks to stay apart
        s = b.items.map((it, n) => { const mark = t === "ol" ? n + 1 + (other ? ")" : ".") : other ? "*" : "-"; return (mark + " " + indent(blocksMd(it, true), mark.length + 1)).replace(/ +$/, ""); }).join("\n");
      }
      if (t !== "ul" && t !== "ol" && (t !== "p" || b.runs.length)) other = false;
      out += (!i ? "" : inItem && prev && prev.t === "p" && list[i - 1] === prev && /^[uo]l$/.test(t) ? "\n" : "\n\n") + s;
      if (t !== "p" || b.runs.length) prev = b;
    });
    return out;
  }
  const fromHtml = (html) => blocksMd(model(tree(html).kids, [], false));

  // ---------- convert Markdown that was typed or pasted as text ----------
  // Formatting that is already there is set aside as \u0001number\u0002 while the text
  // around it is read, then put back.
  function format(html, wide) {
    const kept = [], restore = (s, f) => s.replace(/\u0001(\d+)\u0002/g, (all, n) => f(kept[n]));
    const ctx = { hits: 0, keepIndent: true, code: (s) => restore(s, (k) => k.text) };
    const put = (s) => restore(s, (k) => k.html);
    const flat = (kids) => kids.map((k) => {
      if (isText(k)) return k;
      if (k.tag === "br") return "\n";
      const html = k.tag === "code" ? serial(k) : "<" + k.tag + ">" + line(k.kids) + "</" + k.tag + ">";
      kept.push({ html: html, text: textOf(k) });
      return "\u0001" + (kept.length - 1) + "\u0002";
    }).join("");
    const line = (kids) => {
      const was = ctx.hits, s = put(inline(flat(kids), ctx)).replace(/\n/g, "<br>");
      return ctx.hits > was ? s : kids.map(serial).join("");
    };
    // Paragraphs and loose lines in a row are read together, as the lines they look like
    const region = (group) => {
      const was = ctx.hits, texts = group.map((g) => flat(g.kids).replace(/\n$/, ""));
      let s = texts[0], fence = false;
      const isFence = (t) => FENCE.test(t.split("\n").pop());
      texts.forEach((t, i) => {
        if (i) {
          const together = (r) => r.test(texts[i - 1]) && r.test(t);
          s += (fence || (group[i].tag !== "p" && group[i - 1].tag !== "p") || together(QUOTE) || together(/\|/) ? "\n" : "\n\n") + t;
        }
        if (isFence(t) && !(t.includes("\n") && fenceEnd(t.split("\n"), 0) > 0)) fence = !fence && texts.slice(i + 1).some((x) => /^\s*(`{3,}|~{3,})\s*$/m.test(x));
      });
      const out = put(join(blocks(wide ? dashLists(lines2(s)) : lines2(s), ctx)));
      return ctx.hits > was ? out : group.map((g) => g.raw).join("");
    };
    const lines2 = (s) => s.split("\n"); // the set-aside marks must survive
    const walk = (kids, inItem) => {
      let out = "", group = [], loose = null;
      const endLoose = () => { if (loose) group.push({ tag: "", kids: loose, raw: loose.map(serial).join("") }); loose = null; };
      const end = () => {
        endLoose();
        if (group.length) out += inItem ? group.map((g) => (g.tag ? "<" + g.tag + ">" + line(g.kids) + "</" + g.tag + ">" : line(g.kids))).join("") : region(group);
        group = [];
      };
      kids.forEach((k) => {
        if (!hasBlock(k)) { (loose = loose || []).push(k); return; }
        const t = k.tag, deep = k.kids.some(hasBlock);
        if ((t === "p" || t === "div") && !deep) { endLoose(); group.push({ tag: t, kids: k.kids, raw: serial(k) }); return; }
        end();
        if (t === "pre" || t === "hr" || MARK[t]) out += serial(k);
        else if (/^h/.test(t) && !deep) out += "<" + t + ">" + line(k.kids) + "</" + t + ">";
        else out += "<" + t + ">" + walk(k.kids, inItem || /^(ul|ol|li)$/.test(t)) + "</" + t + ">";
      });
      end();
      return out;
    };
    const out = walk(tree(html).kids, false);
    return { html: ctx.hits ? out : String(html || ""), hits: ctx.hits };
  }

  // ---------- "Format text" ----------
  // Lists typed as "\u2013 milk", "\u00b7 milk" or "-milk". There have to be two in a row, and
  // "-5 degrees" or "-$5" is a number, not a list.
  const DASH = /^([ \t\u00a0]*)(?:([\u2013\u2014\u00b7])(?:[ \t\u00a0]+(?=\S)|(?=[^\s\d\p{Sc}.\u2013\u2014\u00b7]))|(-)(?=[^\s\d\p{Sc}.>-]))/u;
  function dashLists(all) {
    const out = all.slice(), typed = all.map((l) => DASH.exec(l));
    const mark = (i) => (typed[i] ? typed[i][2] || "-" : /^[ \t\u00a0]*-[ \t\u00a0]+\S/.test(all[i]) ? "-" : "");
    for (let i = 0; i < all.length;) {
      const end = fenceEnd(all, i), m = mark(i);
      if (end > 0) { i = end + 1; continue; }
      const run = [i++];
      if (!m) continue;
      for (; i < all.length && (blank(all[i]) || mark(i) === m); i++) if (!blank(all[i])) run.push(i);
      if (run.length > 1) run.forEach((n) => { if (typed[n]) out[n] = typed[n][1] + "- " + all[n].slice(typed[n][0].length); });
    }
    return out;
  }
  // No spaces at the ends of lines, and no more than one blank line in a row. Code is left alone.
  function trimLine(kids) {
    while (kids.length) {
      const last = kids[kids.length - 1];
      if (isText(last)) { if ((kids[kids.length - 1] = last.replace(/[ \t\u00a0]+$/, ""))) return; }
      else { if (!MARK[last.tag]) return; trimLine(last.kids); if (last.kids.length) return; }
      kids.pop();
    }
  }
  function neaten(node) {
    const out = [];
    let blanks = 0, empty = true; // is there nothing on this line yet?
    node.kids.flatMap((k) => (isText(k) ? k.split(/(\n)/).filter(Boolean) : [k])).forEach((k) => {
      const box = hasBlock(k), line = box && /^(p|div)$/.test(k.tag) && !k.kids.some(hasBlock);
      if (k === "\n" || k.tag === "br" || (line && !/\S/.test(textOf(k)))) {
        if (box || !empty) trimLine(out);
        if (box || empty) blanks++;
        if (blanks < 2) out.push(k);
        empty = true;
        return;
      }
      if (box) { trimLine(out); if (k.tag !== "pre" && k.tag !== "hr") neaten(k); empty = true; blanks = 0; }
      else if (k.tag === "code" || /\S/.test(textOf(k))) { empty = false; blanks = 0; }
      out.push(k);
    });
    trimLine(out);
    node.kids = out.length || !node.kids.length ? out : [{ tag: "br", kids: [] }];
  }
  function formatText(html) {
    const was = String(html || ""), made = format(was, true), top = tree(made.html), before = top.kids.map(serial).join("");
    neaten(top);
    const after = top.kids.map(serial).join(""), changed = made.hits > 0 || after !== before;
    return { html: changed ? after : was, changed: changed };
  }

  // ---------- one entry as a file ----------
  // A quoted value: a title can hold colons, quotes or a line of dashes
  const quoted = (v) => JSON.stringify(String(v == null ? "" : v)).replace(/[\u007f-\u009f\u2028\u2029\ufeff]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
  function fileName(title, createdAt) {
    let name = String(title || "").replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff\\/:*?"<>|]/g, " ").replace(/\s+/g, " ").replace(/^[. ]+/, "");
    name = Array.from(name).slice(0, 80).join("").replace(/[. ]+$/, "");
    if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name)) name = "_" + name; // names Windows won't save
    if (!name) { const d = new Date(createdAt), p = (n) => String(n).padStart(2, "0"); name = d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()); }
    return name + ".md";
  }
  function exportFile(e, category) {
    const time = (ts) => new Date(ts).toISOString(), body = fromHtml(e.body);
    const head = ["title: " + quoted(e.title), "subtitle: " + quoted(e.sub), "category: " + quoted(category), "pin: " + quoted(e.pin), "created: " + time(e.createdAt), "updated: " + time(e.updatedAt)];
    return { name: fileName(e.title, e.createdAt), text: "---\n" + head.join("\n") + "\n---\n" + (body ? "\n" + body + "\n" : "") };
  }

  // Reads a file back. A .txt file stays exactly as it was written. The lines at the top of a
  // .md file are only taken as details if they are all ones we write, so nothing from
  // another app's file goes missing. Dates are 0 when the file doesn't give any.
  const DETAILS = { title: 1, subtitle: 1, category: 1, pin: 1, created: 1, updated: 1 };
  function details(all) {
    const end = /^---\s*$/.test(all[0]) ? all.findIndex((l, i) => i && /^---\s*$/.test(l)) : -1, found = {};
    if (end < 2) return null;
    for (const l of all.slice(1, end)) {
      const m = /^([a-z]+):[ \t]*(.*?)[ \t]*$/.exec(l);
      if (!m || !Object.prototype.hasOwnProperty.call(DETAILS, m[1])) return null;
      let v = m[2];
      if (/^".*"$/.test(v)) { try { v = String(JSON.parse(v)); } catch (e) { return null; } }
      found[m[1]] = v;
    }
    return { found: found, rest: all.slice(end + 1).join("\n") };
  }
  function importFile(name, text) {
    const all = lines(String(text).replace(/^\ufeff/, "")), md = !/\.txt$/i.test(name), head = md ? details(all) : null, d = head ? head.found : {};
    // A date with no time is that day here, not in Greenwich
    const time = (v) => { const t = Date.parse(/^\d{4}-\d\d-\d\d$/.test(v || "") ? v + "T12:00" : v || ""); return t > 0 ? t : 0; };
    if (!md && all.length > 1 && !all[all.length - 1]) all.pop(); // the new line that ends a file
    return {
      title: d.title === undefined ? String(name).replace(/\.(md|markdown|txt)$/i, "") : d.title,
      sub: d.subtitle || "", category: d.category || "", pin: d.pin || "", createdAt: time(d.created), updatedAt: time(d.updated),
      html: md ? parse(head ? head.rest : all.join("\n")).html : all.map((l) => "<div>" + (esc(l) || "<br>") + "</div>").join("")
    };
  }

  root.LiferigMarkdown = Object.freeze({ parse: parse, toHtml: (s) => parse(s).html, fromHtml: fromHtml, tidy: tidy, format: format, formatText: formatText, exportFile: exportFile, importFile: importFile, showAddress: showAddress, sameAddress: sameAddress });
  if (typeof module === "object" && module.exports) module.exports = root.LiferigMarkdown;
})(typeof window !== "undefined" ? window : globalThis);
