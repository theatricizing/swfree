import { Parser } from "acorn";

const NS = "$sf";

const IDENT_MAP = {
  location: NS + ".location",
  window: NS + ".window",
  self: NS + ".window",
  globalThis: NS + ".window",
  parent: NS + ".parent",
  top: NS + ".top",
  history: NS + ".history",
  frames: NS + ".window",
  opener: NS + ".window.opener",
  postMessage: NS + ".postMessage",
  importScripts: NS + ".importScripts",
  Worker: NS + ".Worker",
  SharedWorker: NS + ".SharedWorker",
  WebSocket: NS + ".WebSocket",
  EventSource: NS + ".EventSource",
  fetch: NS + ".fetch",
  Request: NS + ".Request",
  XMLHttpRequest: NS + ".XMLHttpRequest",
  localStorage: NS + ".localStorage",
  sessionStorage: NS + ".sessionStorage",
  indexedDB: NS + ".indexedDB",
};

const PARSE_OPTS = {
  ecmaVersion: "latest",
  allowReturnOutsideFunction: true,
  allowAwaitOutsideFunction: true,
  allowImportExportEverywhere: true,
  allowSuperOutsideMethod: true,
  preserveParens: false,
};

function tryParse(code) {
  for (const sourceType of ["module", "script"]) {
    try {
      return Parser.parse(code, Object.assign({ sourceType }, PARSE_OPTS));
    } catch {}
  }
  return null;
}

export function findModuleSources(code) {
  let ast;
  try { ast = Parser.parse(code, Object.assign({ sourceType: "module" }, PARSE_OPTS)); }
  catch { return []; }
  const out = [];
  for (const node of ast.body) {
    if ((node.type === "ImportDeclaration" || node.type === "ExportNamedDeclaration" || node.type === "ExportAllDeclaration") && node.source) {
      out.push({ start: node.source.start, end: node.source.end, value: node.source.value });
    }
  }
  return out;
}

function isFn(n) {
  return n && (n.type === "FunctionDeclaration" || n.type === "FunctionExpression" || n.type === "ArrowFunctionExpression");
}

function patternNames(node, out) {
  if (!node) return;
  switch (node.type) {
    case "Identifier": out.add(node.name); break;
    case "ObjectPattern": for (const p of node.properties) patternNames(p.type === "RestElement" ? p.argument : p.value, out); break;
    case "ArrayPattern": for (const el of node.elements) el && patternNames(el.type === "RestElement" ? el.argument : el, out); break;
    case "AssignmentPattern": patternNames(node.left, out); break;
    case "RestElement": patternNames(node.argument, out); break;
  }
}

function scanVarsAndFns(node, out) {
  if (!node || typeof node !== "object") return;
  if (node.type === "VariableDeclaration" && node.kind === "var") {
    for (const d of node.declarations) patternNames(d.id, out);
  } else if (node.type === "FunctionDeclaration" && node.id) {
    out.add(node.id.name);
  }
  if (isFn(node) && node.type !== "Program") return;
  for (const k in node) {
    if (k === "type" || k === "start" || k === "end") continue;
    const v = node[k];
    if (Array.isArray(v)) { for (const c of v) c && c.type && scanVarsAndFns(c, out); }
    else if (v && v.type && !isFn(v)) scanVarsAndFns(v, out);
    else if (v && v.type && isFn(v) && v.type === "FunctionDeclaration" && v.id) out.add(v.id.name);
  }
}

function scanLexical(body, out) {
  if (!Array.isArray(body)) return;
  for (const s of body) {
    if (!s) continue;
    if (s.type === "VariableDeclaration" && (s.kind === "let" || s.kind === "const")) {
      for (const d of s.declarations) patternNames(d.id, out);
    } else if (s.type === "ClassDeclaration" && s.id) out.add(s.id.name);
    else if (s.type === "FunctionDeclaration" && s.id) out.add(s.id.name);
    else if (s.type === "ImportDeclaration") {
      for (const sp of s.specifiers) out.add(sp.local.name);
    }
  }
}

export function rewriteJs(code, opts = {}) {
  if (!code || typeof code !== "string") return code;
  const ast = tryParse(code);
  if (!ast) return code;

  const edits = [];
  const covered = [];
  const scopes = [];
  const patternProps = new WeakSet();

  const declared = (name) => scopes.some((s) => s.has(name));
  const addEdit = (start, end, text) => {
    for (const c of covered) if (start >= c[0] && end <= c[1]) return;
    edits.push([start, end, text]);
  };
  const cover = (start, end) => covered.push([start, end]);

  function enterFn(node) {
    const s = new Set();
    for (const p of node.params || []) patternNames(p, s);
    if (node.id) s.add(node.id.name);
    if (node.body && node.body.type === "BlockStatement") scanVarsAndFns(node.body, s);
    else if (node.body) scanVarsAndFns(node.body, s);
    scopes.push(s);
  }

  function visit(node, parent, key) {
    if (!node || typeof node.type !== "string") return;
    let pushed = 0;

    if (node.type === "Program") {
      const s = new Set();
      scanVarsAndFns(node, s);
      scanLexical(node.body, s);
      scopes.push(s); pushed++;
    } else if (isFn(node)) {
      enterFn(node); pushed++;
    } else if (node.type === "BlockStatement" && !isFn(parent)) {
      const s = new Set();
      scanLexical(node.body, s);
      scopes.push(s); pushed++;
    } else if (node.type === "CatchClause" && node.param) {
      const s = new Set();
      patternNames(node.param, s);
      scopes.push(s); pushed++;
    } else if (node.type === "ForStatement" || node.type === "ForInStatement" || node.type === "ForOfStatement") {
      const s = new Set();
      scanLexical([node.type === "ForStatement" ? node.init : node.left], s);
      scopes.push(s); pushed++;
    } else if (node.type === "SwitchStatement") {
      const s = new Set();
      for (const c of node.cases) scanLexical(c.consequent, s);
      scopes.push(s); pushed++;
    } else if (node.type === "ObjectPattern") {
      for (const p of node.properties) patternProps.add(p);
    }

    handle(node, parent, key);

    for (const k in node) {
      if (k === "type" || k === "start" || k === "end" || k === "loc" || k === "range") continue;
      const v = node[k];
      if (Array.isArray(v)) { for (const c of v) if (c && typeof c.type === "string") visit(c, node, k); }
      else if (v && typeof v.type === "string") visit(v, node, k);
    }

    while (pushed-- > 0) scopes.pop();
  }

  function memberName(m) {
    if (m.computed) return m.property.type === "Literal" ? String(m.property.value) : null;
    return m.property.type === "Identifier" ? m.property.name : null;
  }

  function handle(node, parent, key) {
    if (node.type === "MemberExpression") {
      const obj = node.object;
      const prop = memberName(node);
      if (prop === "location" && obj.type === "Identifier" && ["window", "self", "globalThis", "document", "top", "parent"].includes(obj.name) && !declared(obj.name)) {
        addEdit(node.start, node.end, NS + ".location");
        cover(node.start, node.end);
        return;
      }
    }

    if (node.type === "ImportExpression") {
      addEdit(node.start, node.start + 6, NS + ".import");
      return;
    }

    if (node.type === "CallExpression" && node.callee.type === "Identifier" && node.callee.name === "eval" && !declared("eval") && node.arguments.length) {
      const a0 = node.arguments[0];
      addEdit(a0.start, a0.start, NS + ".js(");
      addEdit(a0.end, a0.end, ")");
      return;
    }

    if (node.type === "NewExpression" && node.callee.type === "Identifier" && (node.callee.name === "Function") && !declared("Function")) {
      addEdit(node.callee.start, node.callee.end, NS + ".Function");
      return;
    }
    if (node.type === "CallExpression" && node.callee.type === "Identifier" && node.callee.name === "Function" && !declared("Function")) {
      addEdit(node.callee.start, node.callee.end, NS + ".Function");
      return;
    }

    if (node.type === "Identifier") {
      const name = node.name;
      if (!Object.prototype.hasOwnProperty.call(IDENT_MAP, name)) return;
      if (declared(name)) return;
      if (parent && parent.type === "Property" && parent.shorthand) {
        if (key === "value" && !patternProps.has(parent)) addEdit(node.start, node.end, name + ": " + IDENT_MAP[name]);
        return;
      }
      if (!isReference(node, parent, key)) return;
      addEdit(node.start, node.end, IDENT_MAP[name]);
    }
  }

  function isReference(node, parent, key) {
    if (!parent) return true;
    switch (parent.type) {
      case "MemberExpression":
        if (key === "property" && !parent.computed) return false;
        return true;
      case "Property":
        if (key === "key" && !parent.computed) return false;
        return true;
      case "MethodDefinition":
      case "PropertyDefinition":
        if (key === "key" && !parent.computed) return false;
        return true;
      case "VariableDeclarator": return key !== "id";
      case "FunctionDeclaration":
      case "FunctionExpression":
      case "ArrowFunctionExpression":
      case "ClassDeclaration":
      case "ClassExpression":
        return key !== "id" && key !== "params";
      case "LabeledStatement":
      case "BreakStatement":
      case "ContinueStatement": return false;
      case "ImportSpecifier":
      case "ImportDefaultSpecifier":
      case "ImportNamespaceSpecifier":
      case "ExportSpecifier": return false;
      case "AssignmentPattern": return key !== "left";
      case "RestElement":
      case "ArrayPattern":
      case "ObjectPattern": return false;
      default: return true;
    }
  }

  visit(ast, null, null);

  if (!edits.length) return code;
  edits.sort((a, b) => b[0] - a[0]);
  let out = code;
  let lastStart = Infinity;
  for (const [start, end, text] of edits) {
    if (end > lastStart) continue;
    out = out.slice(0, start) + text + out.slice(end);
    lastStart = start;
  }
  if (!tryParse(out)) return code;
  return out;
}
