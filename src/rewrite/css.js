export function rewriteCss(css, core) {
  if (!css) return css;
  return String(css)
    .replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (m, q, u) => {
      if (/^(data:|blob:|about:|#)/i.test(u)) return m;
      return "url(" + q + core.resolve(u) + q + ")";
    })
    .replace(/@import\s+(['"])([^'"]+)\1/gi, (m, q, u) => "@import " + q + core.resolve(u) + q);
}
