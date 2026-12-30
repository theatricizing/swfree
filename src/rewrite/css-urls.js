import { parse, walk, generate } from "css-tree";

function parseCss(css) {
  const order = /\{/.test(css) || /^\s*@/.test(css) ? ["stylesheet", "declarationList"] : ["declarationList", "stylesheet"];
  for (const context of order) {
    try { return parse(css, { context, onParseError() {} }); } catch {}
  }
  return null;
}

function isImport(ctx) {
  return !!(ctx.atrule && ctx.atrule.name && ctx.atrule.name.toLowerCase() === "import");
}

export function forEachCssUrl(css, cb) {
  if (!css) return;
  const ast = parseCss(String(css));
  if (!ast) return;
  walk(ast, function (node) {
    if (node.type === "Url") cb(node.value, isImport(this) ? "import" : "url");
    else if (node.type === "String" && isImport(this)) cb(node.value, "import");
  });
}

export function replaceCssUrls(css, fn) {
  if (!css) return css;
  css = String(css);
  const ast = parseCss(css);
  if (!ast) return css;
  let changed = false;
  walk(ast, function (node) {
    if (node.type === "Url") {
      const rep = fn(node.value, isImport(this) ? "import" : "url");
      if (rep != null && rep !== node.value) { node.value = rep; changed = true; }
    } else if (node.type === "String" && isImport(this)) {
      const rep = fn(node.value, "import");
      if (rep != null && rep !== node.value) { node.value = rep; changed = true; }
    }
  });
  return changed ? generate(ast) : css;
}
