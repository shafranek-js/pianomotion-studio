import { Unzip, UnzipInflate, UnzipPassThrough } from "fflate";

export const MAX_UNCOMPRESSED_ARCHIVE_BYTES = 32 * 1024 * 1024; // 32 MiB
export const MAX_ARCHIVE_ENTRIES = 256;
export const MAX_XML_DEPTH = 256;

export interface UnzipArchiveOptions {
  /** Maximum number of ZIP directory entries allowed before rejecting the archive. */
  maxEntries?: number;
  /** Maximum uncompressed byte size allowed for any single entry. */
  maxEntryBytes?: number;
  /** Optional predicate to select which archive entries to decompress. */
  filter?: (entryName: string) => boolean;
}

export interface XmlNode {
  readonly tagName: string;
  readonly localName: string;
  readonly attributes: Readonly<Record<string, string>>;
  readonly children: readonly XmlNode[];
  readonly text: string;
  getAttribute(name: string): string | null;
  child(localName: string): XmlNode | undefined;
  childrenNamed(localName: string): XmlNode[];
  findFirst(localName: string): XmlNode | undefined;
  findAll(localName: string): XmlNode[];
  textOf(localName: string): string | null;
}

class XmlElementNode implements XmlNode {
  readonly tagName: string;
  readonly localName: string;
  readonly attributes: Record<string, string>;
  readonly children: XmlElementNode[] = [];
  textParts: string[] = [];
  private cachedText: string | null = null;

  constructor(tagName: string, attributes: Record<string, string>) {
    this.tagName = tagName;
    const colonIdx = tagName.indexOf(":");
    this.localName = colonIdx >= 0 ? tagName.slice(colonIdx + 1) : tagName;
    this.attributes = attributes;
  }

  get text(): string {
    if (this.cachedText !== null) return this.cachedText;
    if (this.children.length === 0) {
      this.cachedText = this.textParts.join("");
      return this.cachedText;
    }
    const parts: string[] = [];
    const stack: XmlElementNode[] = [this];
    while (stack.length > 0) {
      const node = stack.pop()!;
      if (node !== this && node.cachedText !== null) {
        parts.push(node.cachedText);
        continue;
      }
      for (let i = 0; i < node.textParts.length; i++) {
        parts.push(node.textParts[i]!);
      }
      for (let i = node.children.length - 1; i >= 0; i--) {
        stack.push(node.children[i]!);
      }
    }
    this.cachedText = parts.join("");
    return this.cachedText;
  }

  getAttribute(name: string): string | null {
    if (Object.prototype.hasOwnProperty.call(this.attributes, name)) {
      return this.attributes[name]!;
    }
    const lower = name.toLowerCase();
    for (const [k, v] of Object.entries(this.attributes)) {
      if (k.toLowerCase() === lower) return v;
    }
    return null;
  }

  child(localName: string): XmlNode | undefined {
    for (const c of this.children) {
      if (c.localName === localName || c.tagName === localName) return c;
    }
    return undefined;
  }

  childrenNamed(localName: string): XmlNode[] {
    const out: XmlNode[] = [];
    for (const c of this.children) {
      if (c.localName === localName || c.tagName === localName) {
        out.push(c);
      }
    }
    return out;
  }

  findFirst(localName: string): XmlNode | undefined {
    const stack: XmlElementNode[] = [];
    for (let i = this.children.length - 1; i >= 0; i--) {
      stack.push(this.children[i]!);
    }
    while (stack.length > 0) {
      const node = stack.pop()!;
      if (node.localName === localName || node.tagName === localName) {
        return node;
      }
      for (let i = node.children.length - 1; i >= 0; i--) {
        stack.push(node.children[i]!);
      }
    }
    return undefined;
  }

  findAll(localName: string): XmlNode[] {
    const out: XmlNode[] = [];
    const stack: XmlElementNode[] = [];
    for (let i = this.children.length - 1; i >= 0; i--) {
      stack.push(this.children[i]!);
    }
    while (stack.length > 0) {
      const node = stack.pop()!;
      if (node.localName === localName || node.tagName === localName) {
        out.push(node);
      }
      for (let i = node.children.length - 1; i >= 0; i--) {
        stack.push(node.children[i]!);
      }
    }
    return out;
  }

  textOf(localName: string): string | null {
    const found = this.child(localName);
    return found ? found.text.trim() : null;
  }
}

export function decodeXmlEntities(raw: string): string {
  if (!raw.includes("&")) return raw;
  return raw.replace(
    /&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g,
    (match, entity: string) => {
      switch (entity) {
        case "amp":
          return "&";
        case "lt":
          return "<";
        case "gt":
          return ">";
        case "quot":
          return '"';
        case "apos":
          return "'";
        default: {
          if (entity.startsWith("#x") || entity.startsWith("#X")) {
            const code = Number.parseInt(entity.slice(2), 16);
            return Number.isInteger(code) && code >= 0 && code <= 0x10ffff
              ? String.fromCodePoint(code)
              : match;
          }
          if (entity.startsWith("#")) {
            const code = Number.parseInt(entity.slice(1), 10);
            return Number.isInteger(code) && code >= 0 && code <= 0x10ffff
              ? String.fromCodePoint(code)
              : match;
          }
          return match;
        }
      }
    },
  );
}

function parseAttributes(attrText: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRegex =
    /([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let match: RegExpExecArray | null;
  while ((match = attrRegex.exec(attrText)) !== null) {
    const name = match[1]!;
    const val = match[2] ?? match[3] ?? "";
    attrs[name] = decodeXmlEntities(val);
  }
  return attrs;
}

/**
 * Parses an XML document string into a lightweight, queryable XmlNode root element.
 * Works identically in browser main thread, Web Workers, and Node.js unit tests.
 */
export interface ParseXmlDocumentOptions {
  /** Reject malformed element nesting and documents with more than one root element. */
  strict?: boolean;
}

export function parseXmlDocument(xmlText: string, options: ParseXmlDocumentOptions = {}): XmlNode {
  const strict = options.strict === true;
  const rootWrapper = new XmlElementNode("#document", {});
  const stack: XmlElementNode[] = [rootWrapper];

  let i = 0;
  const len = xmlText.length;

  // Strip UTF-8 BOM if present
  if (len > 0 && xmlText.charCodeAt(0) === 0xfeff) {
    i = 1;
  }

  while (i < len) {
    const lt = xmlText.indexOf("<", i);
    if (lt === -1) {
      const trailing = xmlText.slice(i);
      if (trailing.trim().length > 0) {
        if (strict && stack.length === 1) {
          throw new Error("Malformed XML document: text is not allowed outside the root element.");
        }
        stack[stack.length - 1]!.textParts.push(decodeXmlEntities(trailing));
      }
      break;
    }

    if (lt > i) {
      const textChunk = xmlText.slice(i, lt);
      if (textChunk.length > 0) {
        if (strict && stack.length === 1 && textChunk.trim().length > 0) {
          throw new Error("Malformed XML document: text is not allowed outside the root element.");
        }
        stack[stack.length - 1]!.textParts.push(decodeXmlEntities(textChunk));
      }
    }

    // Comment <!-- ... -->
    if (xmlText.startsWith("<!--", lt)) {
      const endComment = xmlText.indexOf("-->", lt + 4);
      if (strict && endComment === -1) {
        throw new Error("Malformed XML document: unclosed comment.");
      }
      i = endComment === -1 ? len : endComment + 3;
      continue;
    }

    // CDATA <![CDATA[ ... ]]>
    if (xmlText.startsWith("<![CDATA[", lt)) {
      const endCdata = xmlText.indexOf("]]>", lt + 9);
      if (strict && endCdata === -1) {
        throw new Error("Malformed XML document: unclosed CDATA section.");
      }
      const content =
        endCdata === -1
          ? xmlText.slice(lt + 9)
          : xmlText.slice(lt + 9, endCdata);
      stack[stack.length - 1]!.textParts.push(content);
      i = endCdata === -1 ? len : endCdata + 3;
      continue;
    }

    // Processing instruction <? ... ?>
    if (xmlText.startsWith("<?", lt)) {
      const endPi = xmlText.indexOf("?>", lt + 2);
      if (strict && endPi === -1) {
        throw new Error("Malformed XML document: unclosed processing instruction.");
      }
      i = endPi === -1 ? len : endPi + 2;
      continue;
    }

    // DOCTYPE or other declaration <! ... >
    if (xmlText.startsWith("<!", lt)) {
      let depth = 1;
      let pos = lt + 2;
      let inQuote: string | null = null;
      while (pos < len && depth > 0) {
        const ch = xmlText[pos]!;
        if (inQuote) {
          if (ch === inQuote) inQuote = null;
        } else if (ch === '"' || ch === "'") {
          inQuote = ch;
        } else if (ch === "<") {
          depth++;
        } else if (ch === ">") {
          depth--;
        }
        pos++;
      }
      if (strict && depth > 0) {
        throw new Error("Malformed XML document: unclosed declaration.");
      }
      i = pos;
      continue;
    }

    // Find closing '>' taking quotes into account
    let gt = lt + 1;
    let inQuote: string | null = null;
    while (gt < len) {
      const ch = xmlText[gt]!;
      if (inQuote) {
        if (ch === inQuote) inQuote = null;
      } else if (ch === '"' || ch === "'") {
        inQuote = ch;
      } else if (ch === ">") {
        break;
      }
      gt++;
    }

    if (gt >= len) {
      throw new Error("Malformed XML document: unclosed tag.");
    }

    const rawTag = xmlText.slice(lt + 1, gt).trim();
    i = gt + 1;

    if (rawTag.length === 0) {
      if (strict) throw new Error("Malformed XML document: empty tag.");
      continue;
    }

    // Closing tag </tag>
    if (rawTag.startsWith("/")) {
      const closeName = rawTag.slice(1).trim();
      const closeLocal = closeName.includes(":")
        ? closeName.slice(closeName.indexOf(":") + 1)
        : closeName;
      if (strict) {
        if (stack.length <= 1) {
          throw new Error(`Malformed XML document: unexpected closing tag </${closeName}>.`);
        }
        const top = stack[stack.length - 1]!;
        if (top.tagName !== closeName) {
          throw new Error(
            `Malformed XML document: mismatched closing tag </${closeName}>; expected </${top.tagName}>.`,
          );
        }
        stack.pop();
      } else if (stack.length > 1) {
        const top = stack[stack.length - 1]!;
        if (top.tagName === closeName || top.localName === closeLocal) {
          stack.pop();
        } else {
          // Recover gracefully if mismatched tag
          for (let s = stack.length - 1; s >= 1; s--) {
            if (
              stack[s]!.tagName === closeName ||
              stack[s]!.localName === closeLocal
            ) {
              stack.length = s;
              break;
            }
          }
        }
      }
      continue;
    }

    const selfClosing = rawTag.endsWith("/");
    const tagBody = selfClosing ? rawTag.slice(0, -1).trim() : rawTag;
    const spaceMatch = /\s/.exec(tagBody);
    const tagName = spaceMatch
      ? tagBody.slice(0, spaceMatch.index)
      : tagBody;
    const attrStr = spaceMatch ? tagBody.slice(spaceMatch.index) : "";
    const attrs = attrStr.length > 0 ? parseAttributes(attrStr) : {};

    const element = new XmlElementNode(tagName, attrs);
    if (strict && stack.length === 1 && rootWrapper.children.length > 0) {
      throw new Error("Malformed XML document: multiple root elements are not allowed.");
    }
    stack[stack.length - 1]!.children.push(element);
    if (!selfClosing) {
      if (stack.length >= MAX_XML_DEPTH + 1) {
        throw new Error(`XML document exceeds maximum nesting depth (${MAX_XML_DEPTH}).`);
      }
      stack.push(element);
    }
  }

  if (strict && stack.length > 1) {
    const unclosed = stack[stack.length - 1]!;
    throw new Error(`Malformed XML document: unclosed tag <${unclosed.tagName}>.`);
  }

  const root = rootWrapper.children[0];
  if (!root) {
    throw new Error("Invalid XML document: no root element found.");
  }
  return root;
}

/**
 * Decodes an XML byte buffer (supporting UTF-8, UTF-16 LE, and UTF-16 BE).
 */
export function decodeXmlBytes(bytes: Uint8Array): string {
  if (bytes.byteLength >= 2) {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) {
      return new TextDecoder("utf-16le").decode(bytes.subarray(2));
    }
    if (bytes[0] === 0xfe && bytes[1] === 0xff) {
      return new TextDecoder("utf-16be").decode(bytes.subarray(2));
    }
  }
  if (
    bytes.byteLength >= 3 &&
    bytes[0] === 0xef &&
    bytes[1] === 0xbb &&
    bytes[2] === 0xbf
  ) {
    return new TextDecoder("utf-8").decode(bytes.subarray(3));
  }
  return new TextDecoder("utf-8").decode(bytes);
}

/**
 * Unpacks a ZIP archive (.mxl, .mlx, .mscz) in memory using streaming decompression
 * while strictly enforcing entry count and actual decompressed byte limits per chunk
 * (preventing ZIP bombs with spoofed header sizes).
 */
export function unzipArchiveEntries(
  zipBytes: Uint8Array,
  maxBytes: number = MAX_UNCOMPRESSED_ARCHIVE_BYTES,
  options: UnzipArchiveOptions = {},
): Record<string, Uint8Array> {
  const maxEntries = options.maxEntries ?? MAX_ARCHIVE_ENTRIES;
  const maxEntryBytes = options.maxEntryBytes;
  const filter = options.filter;
  const entries: Record<string, Uint8Array> = {};
  let entryCount = 0;
  let actualTotal = 0;
  let abortError: Error | null = null;

  const sizeLimitError = () =>
    new Error(
      `Compressed score archive exceeds maximum uncompressed size limit (${Math.round(maxBytes / (1024 * 1024))} MiB).`,
    );
  const entrySizeLimitError = (name: string) =>
    new Error(
      `Archive entry "${name}" exceeds maximum uncompressed file size limit (${Math.round((maxEntryBytes ?? maxBytes) / (1024 * 1024))} MiB).`,
    );

  const unzipper = new Unzip((file) => {
    if (abortError) return;
    entryCount += 1;
    if (entryCount > maxEntries) {
      abortError = new Error(
        `Compressed score archive exceeds maximum entry count limit (${maxEntries}).`,
      );
      return;
    }

    if (file.name.endsWith("/")) {
      return;
    }

    if (filter && !filter(file.name)) {
      return;
    }

    if (typeof file.originalSize === "number" && file.originalSize > maxBytes) {
      abortError = sizeLimitError();
      return;
    }
    if (typeof file.originalSize === "number" && maxEntryBytes !== undefined && file.originalSize > maxEntryBytes) {
      abortError = entrySizeLimitError(file.name);
      return;
    }

    if (file.compression !== 0 && file.compression !== 8) {
      abortError = new Error(
        `Unsupported ZIP compression method (${file.compression}) for entry "${file.name}".`,
      );
      return;
    }

    const chunks: Uint8Array[] = [];
    let fileBytes = 0;

    file.ondata = (err, chunk, final) => {
      if (abortError) return;
      if (err) {
        abortError = err instanceof Error ? err : new Error(String(err));
        chunks.length = 0;
        return;
      }
      if (chunk && chunk.byteLength > 0) {
        actualTotal += chunk.byteLength;
        fileBytes += chunk.byteLength;
        if (maxEntryBytes !== undefined && fileBytes > maxEntryBytes) {
          abortError = entrySizeLimitError(file.name);
          chunks.length = 0;
          file.terminate();
          return;
        }
        if (actualTotal > maxBytes) {
          abortError = sizeLimitError();
          chunks.length = 0;
          file.terminate();
          return;
        }
        chunks.push(chunk);
      }
      if (final) {
        if (chunks.length === 0) {
          entries[file.name] = new Uint8Array(0);
        } else if (chunks.length === 1) {
          entries[file.name] = chunks[0]!;
        } else {
          const merged = new Uint8Array(fileBytes);
          let offset = 0;
          for (const part of chunks) {
            merged.set(part, offset);
            offset += part.byteLength;
          }
          entries[file.name] = merged;
        }
        chunks.length = 0;
      }
    };

    try {
      file.start();
    } catch (err) {
      abortError = err instanceof Error ? err : new Error(String(err));
    }
  });

  unzipper.register(UnzipPassThrough);
  unzipper.register(UnzipInflate);

  // Push in bounded slices so a single deflate stream cannot blow up memory before
  // actualTotal triggers abortError.
  const PUSH_CHUNK_BYTES = 16 * 1024;
  for (let offset = 0; offset < zipBytes.byteLength; offset += PUSH_CHUNK_BYTES) {
    const end = Math.min(zipBytes.byteLength, offset + PUSH_CHUNK_BYTES);
    const isFinal = end >= zipBytes.byteLength;
    unzipper.push(zipBytes.subarray(offset, end), isFinal);
    if (abortError) {
      throw abortError;
    }
  }
  if (zipBytes.byteLength === 0) {
    unzipper.push(zipBytes, true);
  }

  if (abortError) {
    throw abortError;
  }

  return entries;
}
