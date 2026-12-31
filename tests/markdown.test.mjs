import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { parse, toHtml, fromHtml, tidy, format, formatText, exportFile, importFile } = require("../public/js/markdown.js");
const { makeSample } = require("../public/js/sample-data.js");

const each = (cases) => { for (const [md, html] of cases) assert.equal(toHtml(md), html, JSON.stringify(md)); };
const untouched = (list) => {
  for (const text of list) {
    const { html, hits } = parse(text);
    assert.equal(hits, 0, text);
    assert.equal(html, "<p>" + text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\n/g, "<br>") + "</p>");
  }
};

test("headings map to the three sizes the editor has", () => {
  each([
    ["# One", "<h2>One</h2>"], ["## Two", "<h3>Two</h3>"], ["### Three", "<h4>Three</h4>"], ["###### Six", "<h4>Six</h4>"],
    ["## Closed ##", "<h3>Closed</h3>"], ["# A *b*\ntext", "<h2>A <em>b</em></h2><p>text</p>"]
  ]);
  untouched(["#hashtag", "####### seven", "# ", "C# is a language"].map((s) => s.trim()));
});

test("bold, italic, strikethrough and underline", () => {
  each([
    ["**a** __b__", "<p><strong>a</strong> <strong>b</strong></p>"], ["*a* _b_", "<p><em>a</em> <em>b</em></p>"], ["***a***", "<p><em><strong>a</strong></em></p>"],
    ["**a *b* c**", "<p><strong>a <em>b</em> c</strong></p>"], ["~~a~~", "<p><s>a</s></p>"], ["<u>a *b*</u>", "<p><u>a <em>b</em></u></p>"],
    ["**Note:**text", "<p><strong>Note:</strong>text</p>"], ["un*frigging*real", "<p>un<em>frigging</em>real</p>"], ["**a\nb**", "<p><strong>a<br>b</strong></p>"]
  ]);
});

test("lists, nesting and bullets", () => {
  each([
    ["- a\n- b", "<ul><li>a</li><li>b</li></ul>"], ["* a\n\n* b", "<ul><li>a</li><li>b</li></ul>"], ["\u2022 a\n\u2022b", "<ul><li>a</li><li>b</li></ul>"],
    ["1. a\n2. b", "<ol><li>a</li><li>b</li></ol>"], ["1. a\n1. b", "<ol><li>a</li><li>b</li></ol>"], ["1) a", "<ol><li>a</li></ol>"],
    ["- a\n  - b\n    1. c\n- d", "<ul><li>a<ul><li>b<ol><li>c</li></ol></li></ul></li><li>d</li></ul>"],
    ["1. a\n  - b\n    - c\n2. d", "<ol><li>a<ul><li>b<ul><li>c</li></ul></li></ul></li><li>d</li></ol>"],
    ["- a\n\t- b", "<ul><li>a<ul><li>b</li></ul></li></ul>"], ["- a\n\n  more\n- b", "<ul><li><p>a</p><p>more</p></li><li>b</li></ul>"],
    ["- a\n\n  ```\n  x\n\n    - y\n  ```", "<ul><li>a<pre>x\n\n  - y</pre></li></ul>"], ["- a\ntext", "<ul><li>a</li></ul><p>text</p>"],
    ["text\n- a", "<p>text</p><ul><li>a</li></ul>"], ["- [ ] a", "<ul><li>[ ] a</li></ul>"]
  ]);
});

test("numbers that can't be kept in a list stay as text", () => {
  untouched(["2019. What a year", "3. c\n4. d", "0. zero"]);
  assert.equal(toHtml("1. a\n\nwhy\n\n2. b"), "<ol><li>a</li></ol><p>why</p><p>2. b</p>");
  assert.equal(toHtml("1. a\n3. c"), "<ol><li>a</li></ol><p>3. c</p>");
});

test("quotes, code and dividers", () => {
  each([
    ["> a\n> b", "<blockquote><p>a<br>b</p></blockquote>"], ["> a\n>\n> - b\n>> c", "<blockquote><p>a</p><ul><li>b</li></ul><blockquote><p>c</p></blockquote></blockquote>"],
    ["`a *b* <i>`", "<p><code>a *b* &lt;i&gt;</code></p>"], ["`` a`b ``", "<p><code>a`b</code></p>"],
    ["```js\n# x\n  **y**\n\n<b>\n```", "<pre># x\n  **y**\n\n&lt;b&gt;</pre>"], ["~~~\n```\n~~~", "<pre>```</pre>"],
    ["a\n---\nb", "<p>a</p><hr><p>b</p>"], ["***", "<hr>"], ["- - -", "<hr>"]
  ]);
});

test("links become text, tables stay readable, pictures are dropped", () => {
  each([
    ["[a](https://x.com)", "<p>a (https://x.com)</p>"], ["[**a**](https://x.com \"t\") b", "<p><strong>a</strong> (https://x.com) b</p>"],
    ["[https://x.com](https://x.com/)", "<p>https://x.com</p>"], ["<https://x.com/a_b_c>", "<p>https://x.com/a_b_c</p>"], ["[mail](mailto:a@b.c)", "<p>mail (a@b.c)</p>"],
    ["a ![pic](https://x.com/i.png)b", "<p>a b</p>"], ["https://x.com/a_b_*c*", "<p>https://x.com/a_b_<em>c</em></p>"],
    ["| a | b |\n|---|:-:|\n| **1** | x \\| y |", "<p>a | b<br><strong>1</strong> | x | y</p>"]
  ]);
});

test("everything is escaped", () => {
  each([
    ["<script>alert(1)</script>", "<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>"], ["# <img src=x onerror=alert(1)>", "<h2>&lt;img src=x onerror=alert(1)&gt;</h2>"],
    ["<u onclick=alert(1)>a</u>", "<p>&lt;u onclick=alert(1)&gt;a&lt;/u&gt;</p>"], ["<U>a</U>", "<p>&lt;U&gt;a&lt;/U&gt;</p>"],
    ["[a](javascript:alert(1))", "<p>a</p>"], ["[a](JaVa\tscript:x)", "<p>[a](JaVa\tscript:x)</p>"], ["[a](data:text/html,x)", "<p>a</p>"],
    ["[a](https://x.com/<script>)", "<p>a (https://x.com/&lt;script&gt;)</p>"], ["```\n</pre><script>\n```", "<pre>&lt;/pre&gt;&lt;script&gt;</pre>"], ["&lt;b&gt;", "<p>&amp;lt;b&amp;gt;</p>"]
  ]);
  // Whatever goes in, only the allowed tags come out, and never with an attribute
  const bits = ["<", ">", "\"", "'", "*", "_", "`", "[", "](", ")", "<u>", "</u>", "javascript:", "onx=", "# ", "- ", "> ", "\n", "|", "\\", "a", " ", "&", "~~", "\u0001", "0", "\u0002"];
  for (let i = 0, n = 7; i < 3000; i++) {
    let s = "";
    for (let k = 0; k < 14; k++) { n = (n * 48271) % 2147483647; s += bits[n % bits.length]; }
    assert.doesNotMatch(toHtml(s).replace(/<\/?(p|h[2-4]|strong|em|u|s|ul|ol|li|blockquote|pre|code)>|<(br|hr)>/g, ""), /[<>]/, s);
  }
});

test("ordinary text is left alone", () => {
  untouched([
    "snake_case and __init__.py", "2 * 3 * 4", "2*3*4 = 24", "x**2 + y**2", "5 * x", "a * b", "*unmatched", "**unmatched", "`unmatched", "~~unmatched", "~5 or ~6",
    "*.js and lib/*.css", ">5 people", ">:(", "-5 degrees", "- ", "f[0](x)", "[note] (later)", "a -- b", "```\nnever closed", "Milk*, eggs*", "a | b", "\u00af\\_(\u30c4)_/\u00af".replace("\\_", "_")
  ].map((s) => s.trimEnd()));
  assert.equal(toHtml("\\*a\\* \\# b"), "<p>*a* # b</p>");
});

test("blank lines: one separates, more leave an empty line", () => {
  each([["a\n\nb", "<p>a</p><p>b</p>"], ["a\n\n\n\nb", "<p>a</p><p><br></p><p>b</p>"], ["\n\na\r\nb\n\n", "<p>a<br>b</p>"], ["", ""]]);
});

test("HTML to Markdown and back is the same for every tag", () => {
  const same = [
    "<p>text</p>", "<p>a<br>b</p>", "<p>a<br><br>b</p>", "<p>a</p><p><br></p><p>b</p>", "<h2>a</h2>", "<h3>a</h3>", "<h4>a</h4>",
    "<p><strong>a</strong></p>", "<p><em>a</em></p>", "<p><u>a</u></p>", "<p><s>a</s></p>", "<p><code>a</code></p>", "<pre>a\n  b\n\n# c</pre>", "<pre>```\nx\n```</pre>", "<hr>",
    "<ul><li>a</li><li>b</li></ul>", "<ol><li>a</li><li>b</li></ol>", "<ul><li>a<ol><li>b<ul><li>c</li></ul></li></ol></li><li>d</li></ul>", "<ul><li>a</li></ul><ul><li>b</li></ul>",
    "<ul><li><p>a</p><p>b</p></li></ul>", "<ul><li>a</li><li><br></li></ul>", "<ul><li>a<pre>b\n\n  c</pre></li></ul>", "<ul><li><h2>a</h2></li></ul>",
    "<blockquote><p>a</p><ul><li>b</li></ul></blockquote>", "<blockquote><blockquote><p>a</p></blockquote></blockquote>", "<blockquote><p>a</p></blockquote><blockquote><p>b</p></blockquote>",
    "<p><strong><em>a</em></strong></p>", "<p><em><strong>a</strong></em></p>", "<p><strong>a<em>b</em></strong><em>c</em></p>", "<p>a<strong>b</strong>c</p>", "<p><strong>Note:</strong>x</p>",
    "<p><s><u><strong>a</strong></u></s></p>", "<h2>a <em>b</em> #</h2>", "<p><code>``</code></p>", "<p><code> </code></p>",
    // text that looks like Markdown has to come back as text
    "<p># a</p>", "<p>- a<br>1. b<br>&gt; c<br>---</p>", "<p>*a* _b_ **c** ~~d~~ `e`</p>", "<p>[a](https://x.com)</p>", "<p>&lt;u&gt;a&lt;/u&gt; &amp;amp;</p>", "<p>\\*a\\ \\</p>",
    "<p>a | b<br>---|---</p>", "<ul><li>- a</li><li># b</li></ul>", "<p>https://x.com/a_b_</p>", "<p>&nbsp;&nbsp;indented</p>", "<p>===</p>"
  ];
  for (const html of same) assert.equal(toHtml(fromHtml(html)), html, fromHtml(html));
  // These have more than one spelling. They come back in the usual one.
  for (const [html, want] of [["<div>a</div>", "<p>a</p>"], ["a<div>b</div>", "<p>a</p><p>b</p>"], ["<p><b>a</b> <i>b</i></p>", "<p><strong>a</strong> <em>b</em></p>"],
    ["<p><strong>a </strong>b</p>", "<p><strong>a</strong> b</p>"], ["<ul><li>a</li><ul><li>b</li></ul></ul>", "<ul><li>a<ul><li>b</li></ul></li></ul>"], ["<blockquote>a</blockquote>", "<blockquote><p>a</p></blockquote>"]]) {
    assert.equal(tidy(html), want);
    assert.equal(toHtml(fromHtml(html)), want);
  }
});

test("Markdown reads well outside LifeRig", () => {
  assert.equal(fromHtml("<h2>T</h2><p>a <strong>b</strong><br>c</p><ul><li>x<ul><li>y</li></ul></li></ul><ol><li>1</li><li>2</li></ol><blockquote><p>q</p></blockquote><pre>c</pre><hr><p><u>u</u> snake_case 2 * 3</p>"),
    "# T\n\na **b**  \nc\n\n- x\n  - y\n\n1. 1\n2. 2\n\n> q\n\n```\nc\n```\n\n---\n\n<u>u</u> snake_case 2 * 3");
});

test("sample entries survive export", () => {
  // A typed bullet is written as it is, so it reads well in other apps, and comes back as a list
  for (const e of makeSample(new Date(2027, 0, 5)).data.journal.entries.filter((x) => !x.body.includes("\u2022"))) assert.equal(toHtml(fromHtml(e.body)), tidy(e.body), e.title);
});

test("format converts typed Markdown and keeps what is already formatted", () => {
  const go = (html, want) => assert.equal(format(html).html, want);
  go("# T<div>- a</div><div>- <strong>b</strong></div>", "<h2>T</h2><ul><li>a</li><li><strong>b</strong></li></ul>");
  go("<p>\u2022 a</p><p>\u2022 b</p>", "<ul><li>a</li><li>b</li></ul>");
  go("<p>- a</p><p>&nbsp;&nbsp;- b</p>", "<ul><li>a<ul><li>b</li></ul></li></ul>");
  go("<h3>Real</h3><ul><li>**x** <em>y</em></li></ul><pre># no</pre>", "<h3>Real</h3><ul><li><strong>x</strong> <em>y</em></li></ul><pre># no</pre>");
  go("<p>```</p><p>a</p><p><br></p><p>&nbsp;<strong>b</strong></p><p>```</p>", "<pre>a\n\n&nbsp;b</pre>");
  go("<div>one</div><div>two **b**</div><div><br></div><div>three</div>", "<p>one<br>two <strong>b</strong></p><p>three</p>");
  go("<p>&gt; a</p><p>&gt; b</p>", "<blockquote><p>a<br>b</p></blockquote>");
  go("<p>**a <em>b</em> c**</p><div>keep</div><h2>x</h2><div>same</div>", "<p><strong>a <em>b</em> c</strong></p><p>keep</p><h2>x</h2><div>same</div>");
  for (const html of ["", "<p>plain</p>", "text<div>more</div>", "<ul><li>a</li></ul>", "<pre>- a\n**b**</pre>", "<p><code>**a**</code></p>", "<p>2 * 3 * 4</p>"]) assert.deepEqual(format(html), { html, hits: 0 });
  const once = format("<p># a</p><p>- b **c**</p>").html;
  assert.equal(format(once).hits, 0);
});

test("format text also takes other dashes, blank lines and stray spaces", () => {
  const go = (html, want) => { const r = formatText(html); assert.equal(r.html, want, html); assert.equal(r.changed, true); assert.deepEqual(formatText(want), { html: want, changed: false }, "twice: " + html); };
  go("<div>\u2013 a</div><div>\u2013 b</div>", "<ul><li>a</li><li>b</li></ul>");
  go("<p>\u00b7a</p><p>\u00b7b</p>", "<ul><li>a</li><li>b</li></ul>");
  go("List<div>-milk</div><div>-<strong>eggs</strong></div>", "<p>List</p><ul><li>milk</li><li><strong>eggs</strong></li></ul>");
  go("<div>- a</div><div>-b</div>", "<ul><li>a</li><li>b</li></ul>");
  go("<div>a</div><div><br></div><div><br></div><div><br></div><div>b</div>", "<div>a</div><div><br></div><div>b</div>");
  go("a<br><br><br><br>b", "a<br><br>b");
  go("<p>a\n\n\nb</p>", "<p>a\n\nb</p>");
  go("<p>a <strong>b </strong> </p><p>c&nbsp;<br>d</p>", "<p>a <strong>b</strong></p><p>c<br>d</p>");
  go("<ul><li>a </li><li> </li></ul>", "<ul><li>a</li><li><br></li></ul>");
  for (const html of ["", "<p>plain</p>", "<div>\u2013 just one</div>", "<div>-5 degrees</div><div>-3 degrees</div>", "<div>-$5 tea</div><div>-$3 bun</div>", "<div>\u20135</div><div>\u20133</div>", "<div>-&gt; a</div><div>-&gt; b</div>",
    "<pre>-a \n\n\n\n-b </pre>", "<p>Groceries:</p><p>MILK</p>", "<p><strong>a</strong> <em>b</em></p>", "a<br><br>b", "<p>  indented</p>", "<hr><p><br></p>"]) assert.deepEqual(formatText(html), { html, changed: false });
  assert.equal(formatText("<div>```</div><div>-a</div><div><br></div><div><br></div><div>-b</div><div>```</div>").html, "<pre>-a\n\n\n-b</pre>");
  // Words never go missing, and a second go finds nothing new
  const bits = ["<div>", "</div>", "<br>", "<p>", "</p>", "\u2013 ", "-", "a", "b ", " ", "<strong>", "</strong>", "\n", "&nbsp;", "<ul><li>", "</li></ul>", "<h2>c</h2>", "\u00b7"];
  for (let i = 0, n = 11; i < 4000; i++) {
    let s = "";
    for (let k = 0; k < 16; k++) { n = (n * 48271) % 2147483647; s += bits[n % bits.length]; }
    const words = (h) => h.replace(/<[^>]*>|&nbsp;/g, "").replace(/[^abc]/g, ""), once = formatText(s).html;
    assert.equal(words(once), words(s), s);
    assert.equal(formatText(formatText(once).html).changed, false, s);
  }
});

test("importing an exported file gives the same entry back", () => {
  const e = { title: "---\nx: \"1\" \\ #", sub: "a: b", body: "<h2>T</h2><p>a <strong>b</strong></p><hr><ul><li>x</li></ul>", pin: "cat", createdAt: Date.UTC(2027, 0, 2, 3), updatedAt: Date.UTC(2027, 0, 3) };
  assert.deepEqual(importFile("x.md", exportFile(e, "Bad: ideas").text), { title: e.title, sub: e.sub, category: "Bad: ideas", pin: "cat", createdAt: e.createdAt, updatedAt: e.updatedAt, html: e.body });
  assert.equal(importFile("2027-01-02.md", exportFile({ ...e, title: "" }, "").text).title, "");
  for (const s of makeSample(new Date(2027, 0, 5)).data.journal.entries.filter((x) => !x.body.includes("\u2022"))) assert.equal(importFile("x.md", exportFile(s, "").text).html, tidy(s.body), s.title);
});

test("other .md files keep everything", () => {
  const got = importFile("My note.md", "\ufeff# Hi\r\n\r\n- a\r\n");
  assert.deepEqual(got, { title: "My note", sub: "", category: "", pin: "", createdAt: 0, updatedAt: 0, html: "<h2>Hi</h2><ul><li>a</li></ul>" });
  assert.match(importFile("a.md", "---\ntitle: A\ntags: [x]\n---\nHi").html, /tags: \[x\]/);
  assert.equal(importFile("a.md", "---\nnot details\n---").html, "<hr><p>not details</p><hr>");
  const own = importFile("a.md", "---\ntitle: My day\ncreated: 2027-01-02\nupdated: nonsense\n---\nHi");
  assert.equal(own.title, "My day");
  assert.equal(new Date(own.createdAt).getDate(), 2);
  assert.equal(own.updatedAt, 0);
  assert.equal(importFile("a.md", "<script>x</script>").html, "<p>&lt;script&gt;x&lt;/script&gt;</p>");
});

test(".txt files stay as they were written", () => {
  assert.equal(importFile("List.v2.TXT", "# not a heading\r\n- a  b\n\n\n**c** <b>\n").html, "<div># not a heading</div><div>- a  b</div><div><br></div><div><br></div><div>**c** &lt;b&gt;</div>");
  assert.equal(importFile("List.v2.TXT", "a").title, "List.v2");
  assert.equal(importFile("a.txt", "---\ntitle: x\n---").title, "a");
});

test("an exported file has safe front matter and a safe name", () => {
  const e = { title: "---\nx: \"1\" \\ #", sub: "a: b", body: "<p>Hi</p>", pin: "all", createdAt: Date.UTC(2027, 0, 2, 3), updatedAt: Date.UTC(2027, 0, 3) };
  assert.equal(exportFile(e, "Bad: ideas").text, "---\ntitle: \"---\\nx: \\\"1\\\" \\\\ #\"\nsubtitle: \"a: b\"\ncategory: \"Bad: ideas\"\npin: \"all\"\ncreated: 2027-01-02T03:00:00.000Z\nupdated: 2027-01-03T00:00:00.000Z\n---\n\nHi\n");
  const name = (title) => exportFile({ title, body: "", createdAt: new Date(2027, 0, 2).getTime(), updatedAt: 0 }).name;
  assert.equal(name(""), "2027-01-02.md");
  assert.equal(name("///"), "2027-01-02.md");
  assert.equal(name("A/B: \"c\"?"), "A B c.md");
  assert.equal(name("../../etc"), "etc.md");
  assert.equal(name("CON"), "_CON.md");
  assert.equal(name("a\u202egpj.exe"), "a gpj.exe.md");
  assert.equal(name("\u00c9t\u00e9 \u{1f600}"), "\u00c9t\u00e9 \u{1f600}.md");
  assert.equal(Array.from(name("\u{1f600}".repeat(200))).length, 83);
});

test("long and hostile text stays quick", () => {
  const start = performance.now();
  assert.match(toHtml("> ".repeat(500) + "deep"), /deep/);
  for (const s of ["*a ", "**a", "_a_*", "[", "[a](", "`", "`a``", "<u>", "\\", "- a\n  ", "> ", "|a", "```\n", "1. ", "~~a"]) { toHtml(s.repeat(3000)); toHtml((s + "\n").repeat(1000)); }
  assert.ok(performance.now() - start < 8000, "took " + (performance.now() - start) + " ms");
});
