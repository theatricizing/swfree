import { createFrame, Frame } from "./frame.js";
import { fetchTransport, isProxyTransport, resolveTransport } from "./transports.js";
import { rewriteJs } from "./rewrite/js.js";

export const VERSION = "0.1.0";
export { createFrame, Frame, fetchTransport, isProxyTransport, resolveTransport, rewriteJs };

const SWFree = { createFrame, Frame, fetchTransport, isProxyTransport, resolveTransport, rewriteJs, VERSION };
export default SWFree;

if (typeof window !== "undefined") window.SWFree = SWFree;
