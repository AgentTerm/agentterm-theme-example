// A small tar writer and a strict tar reader for AgentTerm plugin packages (specification, section 4.1).
// No dependencies, and the system tar is never called.
import zlib from 'node:zlib';
import { LIMITS, pathProblem } from './validate.mjs';

const BLOCK = 512;

function field(header, offset, size, text) {
  const bytes = Buffer.from(text, 'utf8');
  if (bytes.length > size) throw Error(`tar field too long: ${text}`);
  bytes.copy(header, offset);
}
const octal = (value, size) => value.toString(8).padStart(size - 1, '0') + '\0';

// ustar keeps a path in a 100-byte name and a 155-byte prefix, split at a "/".
function split(name) {
  if (Buffer.byteLength(name) <= 100) return { name, prefix: '' };
  for (let at = name.indexOf('/'); at !== -1; at = name.indexOf('/', at + 1)) {
    const prefix = name.slice(0, at), rest = name.slice(at + 1);
    if (rest && Buffer.byteLength(prefix) <= 155 && Buffer.byteLength(rest) <= 100) return { name: rest, prefix };
  }
  throw Error(`${name}: path is too long for a tar header`);
}

function header(entry) {
  const block = Buffer.alloc(BLOCK);
  const { name, prefix } = split(entry.directory ? entry.path + '/' : entry.path);
  field(block, 0, 100, name);
  field(block, 100, 8, octal(entry.directory ? 0o755 : 0o644, 8));
  field(block, 108, 8, octal(0, 8));                                   // owner
  field(block, 116, 8, octal(0, 8));                                   // group
  field(block, 124, 12, octal(entry.directory ? 0 : entry.data.length, 12));
  field(block, 136, 12, octal(0, 12));                                 // time
  block.fill(0x20, 148, 156);                                          // the checksum counts its own field as spaces
  block[156] = entry.directory ? 0x35 : 0x30;                          // '5' directory, '0' file
  field(block, 257, 6, 'ustar\0');
  field(block, 263, 2, '00');
  field(block, 345, 155, prefix);
  let sum = 0;
  for (const byte of block) sum += byte;
  field(block, 148, 8, sum.toString(8).padStart(6, '0') + '\0 ');
  return block;
}

// entries: [{ path, data: Buffer } | { path, directory: true }]. Sorted here, so the order given does not matter.
export function tar(entries) {
  const sorted = [...entries].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const blocks = [];
  for (const entry of sorted) {
    blocks.push(header(entry));
    if (entry.directory) continue;
    blocks.push(entry.data);
    const rest = entry.data.length % BLOCK;
    if (rest) blocks.push(Buffer.alloc(BLOCK - rest));
  }
  blocks.push(Buffer.alloc(BLOCK * 2));
  return Buffer.concat(blocks);
}

// gzip with the time and operating-system bytes fixed, so the same input gives the same bytes on every system.
// (A different zlib version may still compress differently. Build releases with one Node.js version.)
export function gzip(buffer) {
  const packed = zlib.gzipSync(buffer, { level: 9 });
  packed.writeUInt32LE(0, 4);
  packed[9] = 3;
  return packed;
}

const text = (block, offset, size) => {
  const slice = block.subarray(offset, offset + size);
  const end = slice.indexOf(0);
  return slice.subarray(0, end === -1 ? size : end).toString('utf8');
};
const KINDS = { 1: 'a hard link', 2: 'a symbolic link', 3: 'a character device', 4: 'a block device', 6: 'a FIFO',
  x: 'a pax extended header', g: 'a pax global header', L: 'a GNU long name', K: 'a GNU long link' };

// Unpacks agentterm-plugin.tgz in memory and enforces section 4.1. Throws an Error that says what is wrong.
// Returns { files: Map<path, Buffer>, directories: Set<path>, entries, size }.
export function untar(packed, limits = LIMITS) {
  if (packed.length > limits.packed) throw Error('package is larger than 20 MiB');
  let data;
  try { data = zlib.gunzipSync(packed, { maxOutputLength: limits.unpacked + (limits.entries + 2) * BLOCK * 2 }); }
  catch (error) {
    throw Error(error.code === 'ERR_BUFFER_TOO_LARGE' ? 'package unpacks to more than 64 MiB' : `package is not a gzip file (${error.message})`);
  }
  const files = new Map(), directories = new Set();
  let entries = 0, size = 0, offset = 0, ended = false;
  while (offset + BLOCK <= data.length) {
    const block = data.subarray(offset, offset + BLOCK);
    offset += BLOCK;
    if (block.every(byte => byte === 0)) { ended = true; break; }
    let sum = 0;
    for (let index = 0; index < BLOCK; index += 1) sum += index >= 148 && index < 156 ? 0x20 : block[index];
    if (parseInt(text(block, 148, 8).trim() || '-1', 8) !== sum) throw Error('tar header checksum does not match');
    const prefix = text(block, 345, 155), short = text(block, 0, 100);
    let name = text(block, 257, 5) === 'ustar' && prefix ? `${prefix}/${short}` : short;
    const kind = String.fromCharCode(block[156] || 0x30);
    if (kind !== '0' && kind !== '5') throw Error(`${name}: is ${KINDS[kind] || `an entry of type "${kind}"`}; only files and directories are allowed`);
    if (block[124] & 0x80) throw Error(`${name}: size field uses an unsupported encoding`);
    const length = parseInt(text(block, 124, 12).trim() || '0', 8);
    if (!Number.isInteger(length) || length < 0) throw Error(`${name}: bad size field`);
    if (kind === '5') name = name.replace(/\/$/, '');
    const problem = pathProblem(name);
    if (problem) throw Error(`${JSON.stringify(name)}: path ${problem}`);
    if ((entries += 1) > limits.entries) throw Error(`package has more than ${limits.entries} entries`);
    if (files.has(name) || directories.has(name)) throw Error(`${name}: appears twice`);
    for (let at = name.indexOf('/'); at !== -1; at = name.indexOf('/', at + 1)) {
      if (files.has(name.slice(0, at))) throw Error(`${name}: "${name.slice(0, at)}" is a file, not a directory`);
    }
    if (kind === '5') {
      if (length) throw Error(`${name}: a directory cannot have content`);
      directories.add(name);
      continue;
    }
    if ([...files.keys(), ...directories].some(other => other.startsWith(name + '/'))) throw Error(`${name}: is both a file and a directory`);
    if (length > limits.file) throw Error(`${name}: larger than 16 MiB`);
    if ((size += length) > limits.unpacked) throw Error('package unpacks to more than 64 MiB');
    if (offset + length > data.length) throw Error(`${name}: archive ends in the middle of the file`);
    files.set(name, Buffer.from(data.subarray(offset, offset + length)));
    offset += Math.ceil(length / BLOCK) * BLOCK;
  }
  if (!ended) throw Error('archive has no end marker');
  return { files, directories, entries, size };
}
