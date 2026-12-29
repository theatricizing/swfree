export const DEFAULTS = {
  transport: "fetch",
  rewriteCss: true,
  runScripts: true,
  blobifyMedia: true,
  interceptNavigation: true,
  emulateServiceWorker: false,
  loading: "swfree loading…",
};

export function normalizeConfig(opts = {}) {
  return Object.assign({}, DEFAULTS, opts);
}
