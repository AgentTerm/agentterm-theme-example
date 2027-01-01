#!/usr/bin/env node
// Builds agentterm-plugin.tgz and agentterm-plugin.tgz.sha256 from a plugin directory.
// The same files always give the same bytes: entries are sorted, and times and owners are zero.
// No dependencies. Usage: node pack.mjs <directory> <output directory> [--tag v1.2.0] [--repository owner/repo]
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzip, tar } from './archive.mjs';
import { LIMITS, parseArguments, validateDirectory } from './validate.mjs';

export const PACKAGE = 'agentterm-plugin.tgz';

// Returns { errors } when the directory does not pass validation, otherwise { archive, sha256, manifest, entries }.
export function pack(directory, options = {}) {
  const checked = validateDirectory(directory, options);
  if (checked.errors.length) return { errors: checked.errors };
  const entries = [
    ...checked.directories.map(item => ({ path: item, directory: true })),
    ...checked.files.map(item => ({ path: item.path, data: fs.readFileSync(item.absolute) }))
  ];
  let archive;
  try { archive = gzip(tar(entries)); } catch (error) { return { errors: [error.message] }; }
  if (archive.length > LIMITS.packed) return { errors: [`${PACKAGE}: ${archive.length} bytes, the limit is 20 MiB`] };
  const sha256 = crypto.createHash('sha256').update(archive).digest('hex');
  return { errors: [], archive, sha256, manifest: checked.manifest, entries: entries.length };
}

function main(argv) {
  let parsed;
  try { parsed = parseArguments(argv, ['tag', 'repository']); } catch (error) { parsed = { error }; }
  if (parsed.error || parsed.positional.length !== 2) {
    console.error('Usage: node pack.mjs <directory> <output directory> [--tag v1.2.0] [--repository owner/repo]');
    return 2;
  }
  const directory = path.resolve(parsed.positional[0]), output = path.resolve(parsed.positional[1]);
  if (output === directory) { console.error('The output directory must not be the plugin directory itself.'); return 2; }
  // An output directory inside the plugin directory is left out, so packing twice gives the same result.
  const result = pack(directory, { ...parsed.options, skip: [output] });
  if (result.errors.length) {
    console.error(`${result.errors.length} problem(s) in ${parsed.positional[0]}:`);
    for (const error of result.errors) console.error('  ' + error);
    return 1;
  }
  fs.mkdirSync(output, { recursive: true });
  fs.writeFileSync(path.join(output, PACKAGE), result.archive);
  fs.writeFileSync(path.join(output, PACKAGE + '.sha256'), `${result.sha256}  ${PACKAGE}\n`);
  console.log(`${result.manifest.id} ${result.manifest.version}: ${result.entries} entries, ${result.archive.length} bytes`);
  console.log(`sha256 ${result.sha256}`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
