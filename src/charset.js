function decoderFor(label) {
  try { return new TextDecoder(label); } catch { return null; }
}

export function decodeHtml(bytes, contentType) {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return new TextDecoder().decode(bytes);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);

  const fromHeader = /charset\s*=\s*["']?([^\s;"']+)/i.exec(contentType || "");
  let decoder = fromHeader && decoderFor(fromHeader[1]);
  if (!decoder) {
    const head = new TextDecoder("latin1").decode(bytes.subarray(0, 1024));
    const fromMeta = /<meta[^>]+charset\s*=\s*["']?([^\s;"'/>]+)/i.exec(head);
    if (fromMeta && !/^utf-?16/i.test(fromMeta[1])) decoder = decoderFor(fromMeta[1]);
  }
  return (decoder || new TextDecoder()).decode(bytes);
}
