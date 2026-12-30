import { replaceCssUrls } from "./css-urls.js";

export function rewriteCss(css, core) {
  if (!css) return css;
  return replaceCssUrls(String(css), (raw) => {
    if (/^(data:|blob:|about:|#)/i.test(raw)) return null;
    return core.resolve(raw);
  });
}
