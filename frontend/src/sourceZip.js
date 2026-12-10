/**
 * Client-side source packaging, so big project folders fit the upload limit:
 *  - pickSources(): keep only files the indexer reads; drop dependencies,
 *    build output, VCS data and macOS metadata.
 *  - zipSources(): build a .zip in the browser (native CompressionStream deflate).
 *  - inspectZip(): read a .zip's table of contents without uploading it.
 * Mirrors backend/src/indexer/repoIndexer.js (LANG_BY_EXT, SKIP_DIRS, markers).
 */

const SOURCE_EXT = new Set(['js', 'jsx', 'ts', 'tsx', 'mjs', 'cjs', 'py', 'go', 'java', 'kt', 'rb', 'php', 'cs', 'rs', 'c', 'h', 'cpp', 'hpp', 'cc',
  'sql', 'html', 'css', 'vue', 'svelte', 'md', 'yml', 'yaml', 'toml']);
const MARKERS = new Set(['package.json', 'requirements.txt', 'pyproject.toml', 'go.mod', 'pom.xml', 'build.gradle', 'Cargo.toml', 'composer.json', 'Gemfile']);
const JUNK_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'coverage', '__pycache__', '.venv', 'venv', 'target', 'vendor', '.next', '.nuxt',
  'site-packages', 'dist-packages', '__MACOSX', '.mypy_cache', '.pytest_cache', '.turbo', '.cache', '.idea', '.vscode']);
const MAX_FILE_BYTES = 512 * 1024; // the indexer skips bigger files anyway

const baseOf = (p) => p.slice(p.lastIndexOf('/') + 1);
const isMacMeta = (p) => baseOf(p).startsWith('._') || baseOf(p) === '.DS_Store';
function isSource(p) {
  const parts = p.split('/');
  if (parts.slice(0, -1).some((d) => JUNK_DIRS.has(d))) return false;
  const base = parts[parts.length - 1];
  if (isMacMeta(p) || /\.min\.js$/.test(base)) return false;
  return MARKERS.has(base) || SOURCE_EXT.has(base.slice(base.lastIndexOf('.') + 1).toLowerCase());
}

/** [{ path, file }] from a folder pick → { keep, skipped, bytes, root }. Paths are relative to the picked folder. */
export function pickSources(items) {
  const root = items[0]?.path.split('/')[0] || 'repo';
  // Any directory holding pyvenv.cfg is a virtualenv, whatever it's called.
  const venvs = items.filter((i) => baseOf(i.path) === 'pyvenv.cfg').map((i) => i.path.slice(0, -'pyvenv.cfg'.length));
  const keep = [];
  let skipped = 0, bytes = 0;
  for (const it of items) {
    if (!isSource(it.path) || it.file.size > MAX_FILE_BYTES || venvs.some((v) => it.path.startsWith(v))) { skipped++; continue; }
    keep.push({ path: it.path.slice(root.length + 1) || it.path, file: it.file });
    bytes += it.file.size;
  }
  return { keep, skipped, bytes, root };
}

/** Folder drop: walk a dropped directory entry into [{ path, file }]. */
export async function filesFromDrop(dataTransfer) {
  const entry = [...(dataTransfer.items || [])].map((i) => i.webkitGetAsEntry?.()).find(Boolean);
  if (!entry?.isDirectory) return null;
  const out = [];
  const walk = async (e, prefix) => {
    if (e.isFile) {
      out.push({ path: prefix + e.name, file: await new Promise((res, rej) => e.file(res, rej)) });
    } else if (!JUNK_DIRS.has(e.name) || !prefix) {
      const reader = e.createReader();
      for (let batch; (batch = await new Promise((res, rej) => reader.readEntries(res, rej))).length;) {
        for (const child of batch) await walk(child, `${prefix}${e.name}/`);
      }
    }
  };
  await walk(entry, '');
  return out;
}

// ------------------------------------------------------------------ zip writer
const CRC = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
async function deflate(data) {
  if (typeof CompressionStream === 'undefined') return null;
  return new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
}

/** Build a standard .zip Blob from [{ path, file }]. */
export async function zipSources(entries) {
  const enc = new TextEncoder();
  const parts = [], central = [];
  let offset = 0;
  const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1;
  for (const { path, file } of entries) {
    const data = new Uint8Array(await file.arrayBuffer());
    const packed = await deflate(data);
    const [body, method] = packed && packed.length < data.length ? [packed, 8] : [data, 0];
    const name = enc.encode(path);
    const crc = crc32(data);
    const head = (size, sig) => {
      const v = new DataView(new ArrayBuffer(size));
      v.setUint32(0, sig, true);
      return v;
    };
    const l = head(30, 0x04034b50);
    l.setUint16(4, 20, true); l.setUint16(6, 0x0800, true); l.setUint16(8, method, true); l.setUint16(12, DOS_DATE, true);
    l.setUint32(14, crc, true); l.setUint32(18, body.length, true); l.setUint32(22, data.length, true); l.setUint16(26, name.length, true);
    const c = head(46, 0x02014b50);
    c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, method, true); c.setUint16(14, DOS_DATE, true);
    c.setUint32(16, crc, true); c.setUint32(20, body.length, true); c.setUint32(24, data.length, true); c.setUint16(28, name.length, true);
    c.setUint32(42, offset, true);
    parts.push(l.buffer, name, body);
    central.push(c.buffer, name);
    offset += 30 + name.length + body.length;
  }
  const cdSize = central.reduce((s, p) => s + p.byteLength, 0);
  const e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, entries.length, true); e.setUint16(10, entries.length, true);
  e.setUint32(12, cdSize, true); e.setUint32(16, offset, true);
  return new Blob([...parts, ...central, e.buffer], { type: 'application/zip' });
}

// ------------------------------------------------------------------ zip reader
/** Table-of-contents summary of a .zip File (zip64 aware), or null if it can't be read. */
export async function inspectZip(file) {
  try {
    const tailStart = Math.max(0, file.size - 65557);
    const tail = new DataView(await file.slice(tailStart).arrayBuffer());
    let eocd = -1;
    for (let i = tail.byteLength - 22; i >= 0; i--) if (tail.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) return null;
    let count = tail.getUint16(eocd + 10, true), cdSize = tail.getUint32(eocd + 12, true), cdOff = tail.getUint32(eocd + 16, true);
    if (eocd >= 20 && tail.getUint32(eocd - 20, true) === 0x07064b50) { // zip64 locator
      const z = new DataView(await file.slice(Number(tail.getBigUint64(eocd - 12, true))).slice(0, 56).arrayBuffer());
      count = Number(z.getBigUint64(32, true)); cdSize = Number(z.getBigUint64(40, true)); cdOff = Number(z.getBigUint64(48, true));
    }
    const cd = new DataView(await file.slice(cdOff, cdOff + cdSize).arrayBuffer());
    const dec = new TextDecoder();
    let p = 0, source = 0, macMeta = 0, files = 0;
    for (let n = 0; n < count && p + 46 <= cd.byteLength; n++) {
      const nameLen = cd.getUint16(p + 28, true), extra = cd.getUint16(p + 30, true), comment = cd.getUint16(p + 32, true);
      const name = dec.decode(new Uint8Array(cd.buffer, p + 46, nameLen)).replace(/\\/g, '/');
      p += 46 + nameLen + extra + comment;
      if (name.endsWith('/')) continue;
      files++;
      if (isMacMeta(name)) macMeta++;
      else if (isSource(name)) source++;
    }
    return { files, source, macMeta };
  } catch {
    return null; // unusual archive: let the server decide
  }
}
