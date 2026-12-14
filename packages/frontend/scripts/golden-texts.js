// node scripts/golden-texts.js <out.json> <file...>   (run from packages/frontend)
//
// The golden list of a zone: every text a salon user can read that is typed
// into the given screens, as it is today, one entry per text with its file
// and line. Taken BEFORE the texts move to the catalogue (messages/*.json),
// so a spec can check that every sentence the move added is word for word
// one of these.
//
// What counts as one text:
// - a run of JSX children (text, {"literal"}, {expression}) up to the next
//   element; <strong>/<b>/<em> inside the run stay in it as <>…</>;
// - a string or template literal (a "+" chain is one text);
// - in both, whatever is put in at run time (${…} or {expression}) is "¤".
// Whitespace is collapsed and the text trimmed. Class names, keys, ids,
// imports, types, t("…") keys and console calls are left out.
const ts = require("typescript");
const fs = require("fs");
const path = require("path");

const [out, ...files] = process.argv.slice(2);
const INLINE = new Set(["strong", "b", "em"]);
const SKIP_ATTR =
  /^(className|class|id|key|href|src|type|name|value|variant|size|role|htmlFor|data-.*|style|rel|target|method|autoComplete|inputMode|mode|as|color|d|viewBox|fill|stroke.*|xmlns|locale|lang|dir|pattern|accept|format|side|align|min|max|step)$/;
const READ_ATTR = /^(placeholder|title|aria-label|label|description|confirmLabel|alt)$/;

const clean = (s) => s.replace(/\s+/g, " ").trim();
const hasWords = (s) => /[a-záéíóúñü]{2,}/i.test(s.replace(/¤/g, " "));
/**
 * CSS classes, ids, paths, locales, keys and values like "draft": a camelCase
 * word, a single lowercase word, or words that are all code-like tokens. A
 * single lowercase word still counts as text where it is a fallback shown on
 * screen (`?? "servicio"`), see isFallback.
 */
function looksCode(s) {
  const x = s.replace(/¤/g, " ¤ ").trim();
  if (/^[a-z]+[A-Z][A-Za-z]*$/.test(x)) return true;
  if (/[A-ZÁÉÍÓÚÑ¿¡áéíóúñ]/.test(x)) return false;
  const words = x.split(/\s+/);
  return words.length === 1 || words.every((w) => /[-_/:\d]/.test(w));
}
const isFallback = (n) =>
  ts.isBinaryExpression(n.parent) && /^(\?\?|\|\|)$/.test(n.parent.operatorToken.getText()) && n.parent.right === n;

/** JSX text as React renders it: lines trimmed, blank lines dropped, the rest joined by a space. */
function jsxText(raw) {
  const lines = raw.split(/\r\n|\n|\r/);
  if (lines.length === 1) return raw;
  return lines
    .map((l, i) => {
      let x = l.replace(/\t/g, " ");
      if (i > 0) x = x.replace(/^ +/, "");
      if (i < lines.length - 1) x = x.replace(/ +$/, "");
      return x;
    })
    .filter(Boolean)
    .join(" ");
}

function attrName(node) {
  for (let p = node.parent; p; p = p.parent) {
    if (ts.isJsxAttribute(p)) return p.name.getText();
    if (ts.isJsxElement(p) || ts.isJsxSelfClosingElement(p) || ts.isSourceFile(p)) return null;
  }
  return null;
}

function skipped(node) {
  if (ts.isExpressionStatement(node.parent)) return true; // "use client"
  for (let p = node.parent; p; p = p.parent) {
    if (ts.isImportDeclaration(p) || ts.isExportDeclaration(p) || ts.isLiteralTypeNode(p) || ts.isTypeNode(p)) return true;
    if (ts.isCallExpression(p)) {
      const callee = p.expression.getText();
      if (/^(t|console\.\w+|setInterval|setTimeout|require)$/.test(callee)) return true;
      // Only the call's arguments: the texts of `["…", "…"].join("\n")`
      // are in the callee and are read.
      const inArgs = p.arguments.some((a) => a.pos <= node.pos && node.end <= a.end);
      if (inArgs && /\.(includes|split|join|get|toLocaleDateString|toLocaleString|replace|test)$/.test(callee)) return true;
    }
    if (ts.isBinaryExpression(p) && /^(===|!==)$/.test(p.operatorToken.getText())) return true;
    if (ts.isJsxAttribute(p)) return SKIP_ATTR.test(p.name.getText());
    if (ts.isJsxElement(p) || ts.isJsxSelfClosingElement(p) || ts.isSourceFile(p)) return false;
  }
  return false;
}

function flat(n) {
  if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) return n.text;
  if (ts.isTemplateExpression(n)) return n.head.text + n.templateSpans.map((s) => "¤" + s.literal.text).join("");
  if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.PlusToken) return flat(n.left) + flat(n.right);
  if (ts.isParenthesizedExpression(n)) return flat(n.expression);
  return "¤";
}

function tagOf(el) {
  return ts.isJsxElement(el) ? el.openingElement.tagName.getText() : el.tagName.getText();
}

/** The JSX children of an element, cut into runs at every element that is not inline. */
function runs(children) {
  const result = [];
  let current = "";
  let start = null;
  const flush = () => {
    if (current) result.push({ text: current, node: start });
    current = "";
    start = null;
  };
  const piece = (child) => {
    if (ts.isJsxText(child)) return jsxText(child.text);
    if (ts.isJsxExpression(child)) {
      if (!child.expression) return "";
      const e = child.expression;
      if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return e.text;
      return "¤";
    }
    if (ts.isJsxElement(child) && INLINE.has(tagOf(child))) return "<>" + child.children.map(piece).join("") + "</>";
    return null;
  };
  for (const child of children) {
    const p = piece(child);
    if (p === null) {
      flush();
      continue;
    }
    if (start === null && p.trim()) start = child;
    current += p;
  }
  flush();
  return result;
}

const golden = [];
for (const file of files) {
  const src = ts.createSourceFile(file, fs.readFileSync(path.resolve(file), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const add = (text, node) => {
    const t = clean(text);
    if (t && hasWords(t)) golden.push({ file, line: src.getLineAndCharacterOfPosition(node.getStart()).line + 1, text: t });
  };
  const visit = (n) => {
    if ((ts.isJsxElement(n) || ts.isJsxFragment(n)) && !(ts.isJsxElement(n) && INLINE.has(tagOf(n)) && runs([n]).length)) {
      for (const r of runs(n.children)) if (r.node) add(r.text, r.node);
    }
    const isText = ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isTemplateExpression(n);
    const isChain = ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.PlusToken;
    if ((isText || isChain) && !skipped(n)) {
      const text = clean(flat(n));
      const attr = attrName(n);
      const readable = attr && READ_ATTR.test(attr);
      if (hasWords(text) && (readable || isFallback(n) || !looksCode(text))) add(text, n);
      if (isText) return void (ts.isTemplateExpression(n) && n.templateSpans.forEach((s) => visit(s.expression)));
    }
    ts.forEachChild(n, visit);
  };
  visit(src);
}
fs.writeFileSync(out, JSON.stringify(golden, null, 2) + "\n");
console.log(files.map((f) => `${golden.filter((g) => g.file === f).length}\t${f}`).join("\n"));
