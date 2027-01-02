#!/usr/bin/env node
// Checks an AgentTerm plugin directory against the plugin specification, version 1.
// No dependencies. Usage: node validate.mjs <directory> [--tag v1.2.0] [--repository owner/repo]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const MANIFEST = 'agentterm-plugin.json';
const KiB = 1024, MiB = 1024 * KiB;
export const LIMITS = Object.freeze({
  manifest: 256 * KiB,   // the manifest file
  file: 16 * MiB,        // one file
  unpacked: 64 * MiB,    // all files together
  packed: 20 * MiB,      // agentterm-plugin.tgz
  entries: 2000          // files and directories
});
// Assistants the application ships with. A template may name one of these or an agent from the same plugin.
export const BUILTIN_AGENTS = Object.freeze(['claude', 'codex', 'gemini', 'grok', 'shell']);
// Languages the built-in language servers already cover. A plugin cannot replace them.
export const BUILTIN_LANGUAGES = Object.freeze(['c', 'cpp', 'objective-c', 'swift', 'go', 'rust', 'python']);
export const PERMISSIONS = Object.freeze(['sessions:read', 'terminal:read', 'terminal:write', 'workspace:read',
  'workspace:write', 'git:read', 'notifications', 'navigate', 'terminal:fill']);
export const MAX_NETWORK_HOSTS = 8;
export const CONTRIBUTION_KINDS = Object.freeze(['agents', 'languageServers', 'themes', 'snippets', 'templates', 'commands']);
// Never packed, at any depth.
export const EXCLUDED = Object.freeze(['.git', '.github', 'node_modules']);

const TOP = ['manifestVersion', 'id', 'name', 'version', 'description', 'author', 'license', 'homepage', 'engines',
  'contributes', 'main', 'panels', 'permissions'];
const ID = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/;
const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z][0-9A-Za-z.-]*)?$/;
const RANGE = /^>=(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const ITEM = /^[a-z0-9][a-z0-9-]{0,39}$/;
const COMMAND = /^[A-Za-z0-9._-]{1,64}$/;
const ICON = /^[MmLlHhVvCcSsQqTtAaZz0-9\s,.+-]+$/;
const COLOR = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const HOST = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
// A snippet's multi-line text keeps line feeds and tabs; carriage returns and the rest are refused.
const CONTROL_TEXT = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u2028\u2029]/;
const PARAM = /^[A-Za-z][A-Za-z0-9_]{0,31}$/;
const PLACEHOLDER = /\{\{([A-Za-z][A-Za-z0-9_]{0,31})\}\}/g;
export const SNIPPET_TARGETS = Object.freeze(['shell', 'agent', 'any']);
export const MAX_SNIPPET_PARAMS = 8;
const THEME_COLORS = ['bg', 'side', 'panel', 'tile', 'line', 'muted', 'ink', 'accent', 'red', 'green'];
const THEME_TERMINAL = ['background', 'foreground', 'cursor', 'ansi'];
const THEME_EDITOR = ['comment', 'keyword', 'string', 'number', 'type', 'function', 'variable'];

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isText = value => typeof value === 'string';
const length = value => [...value].length;   // characters, not UTF-16 units

// Why a path inside the package is not acceptable, or '' when it is.
export function pathProblem(value) {
  if (!isText(value) || !value) return 'must be a non-empty string';
  if (value.includes('\\')) return 'must not contain a backslash';
  if (value.startsWith('/')) return 'must not start with "/"';
  if (value.includes('\0')) return 'must not contain a NUL character';
  const parts = value.split('/');
  if (parts.includes('..')) return 'must not contain ".."';
  if (parts.includes('') || parts.includes('.')) return 'must not contain empty or "." segments';
  return '';
}

// Returns a list of "<field>: <reason>" strings. An empty list means the manifest follows the specification.
export function validateManifest(manifest) {
  const errors = [];
  const fail = (field, reason) => errors.push(`${field}: ${reason}`);
  if (!isObject(manifest)) return ['manifest: must be a JSON object'];

  const unknown = (object, allowed, prefix) => {
    for (const key of Object.keys(object)) if (!allowed.includes(key)) fail(prefix + key, 'unknown field');
  };
  const text = (value, field, min, max) => {
    if (!isText(value)) { fail(field, 'must be a string'); return false; }
    const size = length(value);
    if (size < min || size > max) { fail(field, `must be ${min}–${max} characters, found ${size}`); return false; }
    return true;
  };
  const label = (value, field) => {   // a title or name the specification gives no length for
    if (!isText(value) || !value.trim()) { fail(field, 'must be a non-empty string'); return false; }
    return true;
  };
  const list = (value, field, min = 0, max = Infinity) => {
    if (!Array.isArray(value)) { fail(field, 'must be an array'); return false; }
    if (value.length < min || value.length > max) {
      fail(field, max === Infinity ? `must have at least ${min} item(s)` : `must have ${min}–${max} items, found ${value.length}`);
      return false;
    }
    return true;
  };

  unknown(manifest, TOP, '');
  if (manifest.manifestVersion !== 1) fail('manifestVersion', 'is required and must be the number 1');
  if (!isText(manifest.id) || !ID.test(manifest.id)) fail('id', 'is required and must be "<GitHub owner>/<repository>"');
  text(manifest.name, 'name', 1, 60);
  if (!isText(manifest.version) || !VERSION.test(manifest.version)) {
    fail('version', isText(manifest.version) && /^v/i.test(manifest.version)
      ? 'must not start with "v"' : 'is required and must be MAJOR.MINOR.PATCH with an optional -prerelease suffix');
  }
  text(manifest.description, 'description', 1, 200);
  for (const key of ['author', 'license']) if (key in manifest && !isText(manifest[key])) fail(key, 'must be a string');
  if ('homepage' in manifest) {
    let ok = isText(manifest.homepage) && manifest.homepage.startsWith('https://');
    if (ok) try { ok = new URL(manifest.homepage).protocol === 'https:'; } catch { ok = false; }
    if (!ok) fail('homepage', 'must be an https:// URL');
  }
  if (!isObject(manifest.engines)) fail('engines', 'is required and must be an object');
  else {
    unknown(manifest.engines, ['agentterm'], 'engines.');
    if (!isText(manifest.engines.agentterm) || !RANGE.test(manifest.engines.agentterm)) {
      fail('engines.agentterm', 'is required and must look like ">=0.3.0" (only >= is supported)');
    }
  }

  // A page the user may open in the browser: shown and opened, never fetched or run by the application.
  const https = (value, field) => {
    let ok = isText(value) && value.startsWith('https://') && value.length <= 300 && !CONTROL.test(value) && !/\s/.test(value);
    if (ok) try {
      const url = new URL(value);
      ok = url.protocol === 'https:' && !url.username && !url.password && !/^https:\/\/[^/?#]*@/.test(value) && !value.includes('\\') && !url.hostname.endsWith('.localhost') &&
        /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/.test(url.hostname);
    } catch { ok = false; }
    if (!ok) fail(field, 'must be an https:// URL with a host name (not an IP address or localhost) of at most 300 characters');
  };
  const line = (value, field, max, min = 1) => {   // one line of text without control characters
    if (!isText(value)) return fail(field, 'must be a string');
    if (CONTROL.test(value)) return fail(field, 'must be a single line without control characters');
    const size = length(value);
    if (size < min || size > max || min > 0 && !value.trim()) fail(field, `must be ${min}–${max} characters, found ${size}`);
  };

  // Contribution ids are unique inside the plugin, because the application refers to them as "<plugin id>:<contribution id>".
  const seen = new Map();
  const itemId = (item, field, kind) => {
    if (!isText(item.id) || !ITEM.test(item.id)) { fail(field + '.id', 'must match ^[a-z0-9][a-z0-9-]{0,39}$'); return; }
    if (seen.has(item.id)) fail(field + '.id', `"${item.id}" is already used by ${seen.get(item.id)}`);
    else seen.set(item.id, kind);
  };
  const commandFields = (item, field) => {
    if (list(item.commands, field + '.commands', 1, 4)) item.commands.forEach((name, index) => {
      if (!isText(name) || !COMMAND.test(name)) {
        fail(`${field}.commands[${index}]`, 'must be an executable name matching ^[A-Za-z0-9._-]{1,64}$, not a path');
      }
    });
    if ('args' in item && list(item.args, field + '.args', 0, 16)) item.args.forEach((arg, index) => {
      if (!isText(arg) || length(arg) > 200 || /[\u0000-\u001f\u007f\u2028\u2029]/.test(arg)) fail(`${field}.args[${index}]`, 'must be a string of at most 200 characters without control characters');
    });
  };
  const each = (kind, allowed, check) => {
    const items = manifest.contributes[kind];
    if (items === undefined || !list(items, 'contributes.' + kind)) return;
    items.forEach((item, index) => {
      const field = `contributes.${kind}[${index}]`;
      if (!isObject(item)) return fail(field, 'must be an object');
      unknown(item, allowed, field + '.');
      itemId(item, field, 'contributes.' + kind);
      check(item, field);
    });
  };
  const colors = (object, field, keys) => {
    if (!isObject(object)) return fail(field, 'must be an object');
    unknown(object, keys, field + '.');
    for (const key of keys) {
      if (!(key in object) || key === 'ansi') continue;
      if (!isText(object[key]) || !COLOR.test(object[key])) fail(`${field}.${key}`, 'must be #rgb, #rrggbb or #rrggbbaa');
    }
  };

  if ('contributes' in manifest && !isObject(manifest.contributes)) fail('contributes', 'must be an object');
  else if (manifest.contributes) {
    unknown(manifest.contributes, CONTRIBUTION_KINDS, 'contributes.');

    each('agents', ['id', 'name', 'commands', 'args', 'icon', 'install'], (item, field) => {
      if ('install' in item) https(item.install, field + '.install');
      label(item.name, field + '.name');
      if (BUILTIN_AGENTS.includes(item.id)) fail(field + '.id', `"${item.id}" is a built-in assistant`);
      commandFields(item, field);
      if ('icon' in item) {
        if (!isText(item.icon) || !item.icon || item.icon.length > 4000 || !ICON.test(item.icon)) {
          fail(field + '.icon', 'must be one SVG path "d" value: path commands and numbers only, at most 4000 characters');
        }
      }
    });

    each('languageServers', ['id', 'languages', 'commands', 'args', 'options', 'install'], (item, field) => {
      if ('install' in item) https(item.install, field + '.install');
      if (list(item.languages, field + '.languages', 1)) item.languages.forEach((language, index) => {
        if (!isText(language) || !language) fail(`${field}.languages[${index}]`, 'must be a Monaco language id');
        else if (BUILTIN_LANGUAGES.includes(language)) {
          fail(`${field}.languages[${index}]`, `"${language}" is covered by a built-in language server and cannot be replaced`);
        }
      });
      commandFields(item, field);
      if ('options' in item && !isObject(item.options)) fail(field + '.options', 'must be an object');
    });

    each('themes', ['id', 'name', 'appearance', 'colors', 'terminal', 'editor'], (item, field) => {
      label(item.name, field + '.name');
      if (item.appearance !== 'dark' && item.appearance !== 'light') fail(field + '.appearance', 'must be "dark" or "light"');
      if ('colors' in item) colors(item.colors, field + '.colors', THEME_COLORS);
      if ('editor' in item) colors(item.editor, field + '.editor', THEME_EDITOR);
      if ('terminal' in item) {
        colors(item.terminal, field + '.terminal', THEME_TERMINAL);
        const ansi = isObject(item.terminal) ? item.terminal.ansi : undefined;
        if (ansi !== undefined) {
          if (!Array.isArray(ansi) || ansi.length !== 16) fail(field + '.terminal.ansi', 'must be an array of exactly 16 colours');
          else ansi.forEach((value, index) => {
            if (!isText(value) || !COLOR.test(value)) fail(`${field}.terminal.ansi[${index}]`, 'must be #rgb, #rrggbb or #rrggbbaa');
          });
        }
      }
    });

    each('snippets', ['id', 'title', 'command', 'text', 'target', 'params', 'description', 'group'], (item, field) => {
      label(item.title, field + '.title');
      // command: one line. text: may span lines, and reaches the terminal as one bracketed paste.
      let body = null, where = field + '.command';
      if (('command' in item) === ('text' in item)) fail(field, 'needs exactly one of "command" (one line) or "text" (may span lines)');
      else if ('command' in item) {
        if (!isText(item.command) || !item.command) fail(where, 'must be a non-empty string');
        else if (length(item.command) > 500) fail(where, 'must be at most 500 characters');
        else if (CONTROL.test(item.command)) fail(where, 'must be a single line without control characters');
        else body = item.command;
      } else {
        where = field + '.text';
        if (!isText(item.text) || !item.text.trim()) fail(where, 'must be a non-empty string');
        else if (length(item.text) > 4000) fail(where, 'must be at most 4000 characters');
        else if (CONTROL_TEXT.test(item.text)) fail(where, 'must not contain control characters other than line feeds (\\n) and tabs');
        else body = item.text;
      }
      if ('target' in item && !SNIPPET_TARGETS.includes(item.target)) fail(field + '.target', 'must be "shell", "agent" or "any"');
      if ('description' in item) line(item.description, field + '.description', 200);
      if ('group' in item) line(item.group, field + '.group', 30);
      const names = new Set();
      if ('params' in item && list(item.params, field + '.params', 1, MAX_SNIPPET_PARAMS)) item.params.forEach((param, index) => {
        const at = `${field}.params[${index}]`;
        if (!isObject(param)) return fail(at, 'must be an object');
        unknown(param, ['name', 'label', 'default'], at + '.');
        if (!isText(param.name) || !PARAM.test(param.name)) fail(at + '.name', 'must match ^[A-Za-z][A-Za-z0-9_]{0,31}$');
        else if (names.has(param.name)) fail(at + '.name', `"${param.name}" is declared twice`);
        else names.add(param.name);
        if ('label' in param) line(param.label, at + '.label', 60);
        if ('default' in param) line(param.default, at + '.default', 200, 0);
      });
      if (body !== null) {
        const used = new Set([...body.matchAll(PLACEHOLDER)].map(found => found[1]));
        for (const name of used) if (!names.has(name)) fail(where, `placeholder {{${name}}} is not declared in params`);
        for (const name of names) if (!used.has(name)) fail(field + '.params', `parameter "${name}" is not used in the snippet`);
      }
    });

    const agents = Array.isArray(manifest.contributes.agents)
      ? manifest.contributes.agents.filter(isObject).map(agent => agent.id) : [];
    each('templates', ['id', 'name', 'sessions', 'split'], (item, field) => {
      label(item.name, field + '.name');
      if (list(item.sessions, field + '.sessions', 1, 4)) item.sessions.forEach((session, index) => {
        const at = `${field}.sessions[${index}]`;
        if (!isObject(session)) return fail(at, 'must be an object');
        unknown(session, ['agent', 'title'], at + '.');
        if (!BUILTIN_AGENTS.includes(session.agent) && !agents.includes(session.agent)) {
          fail(at + '.agent', `must be a built-in assistant (${BUILTIN_AGENTS.join(', ')}) or the id of an agent in this plugin`);
        }
        label(session.title, at + '.title');
      });
      if ('split' in item && typeof item.split !== 'boolean') fail(field + '.split', 'must be true or false');
    });

    each('commands', ['id', 'title'], (item, field) => label(item.title, field + '.title'));
    if (Array.isArray(manifest.contributes.commands) && manifest.contributes.commands.length && !('main' in manifest)) {
      fail('contributes.commands', 'needs "main": commands call a handler registered by the plugin\'s code');
    }
  }

  if ('main' in manifest) { const problem = pathProblem(manifest.main); if (problem) fail('main', problem); }
  if ('panels' in manifest && list(manifest.panels, 'panels')) {
    const ids = new Set();
    manifest.panels.forEach((panel, index) => {
      const field = `panels[${index}]`;
      if (!isObject(panel)) return fail(field, 'must be an object');
      unknown(panel, ['id', 'title', 'entry'], field + '.');
      if (!isText(panel.id) || !ITEM.test(panel.id)) fail(field + '.id', 'must match ^[a-z0-9][a-z0-9-]{0,39}$');
      else if (ids.has(panel.id)) fail(field + '.id', `"${panel.id}" is already used by another panel`);
      else ids.add(panel.id);
      label(panel.title, field + '.title');
      const problem = pathProblem(panel.entry);
      if (problem) fail(field + '.entry', problem);
    });
    if (manifest.panels.length && !('main' in manifest)) fail('panels', 'needs "main": a panel can only talk to the plugin\'s own host');
  }
  if ('permissions' in manifest && list(manifest.permissions, 'permissions')) {
    const granted = new Set();
    let hosts = 0;
    manifest.permissions.forEach((permission, index) => {
      const field = `permissions[${index}]`;
      if (!isText(permission)) return fail(field, 'must be a string');
      if (granted.has(permission)) return fail(field, `"${permission}" is listed twice`);
      granted.add(permission);
      if (PERMISSIONS.includes(permission)) return;
      if (permission.startsWith('network:')) {
        const host = permission.slice(8);
        hosts += 1;
        if (!HOST.test(host) || /^\d+$/.test(host.split('.').pop())) {
          fail(field, 'network:<host> needs a complete lowercase host name, without scheme, port, path or wildcard');
        }
        return;
      }
      fail(field, `unknown permission "${permission}"`);
    });
    if (hosts > MAX_NETWORK_HOSTS) fail('permissions', `at most ${MAX_NETWORK_HOSTS} network:<host> permissions, found ${hosts}`);
    if (manifest.permissions.length && !('main' in manifest)) fail('permissions', 'needs "main": only plugin code uses permissions');
  }
  return errors;
}

// Files the manifest points at.
export function referencedFiles(manifest) {
  const files = [];
  if (isObject(manifest)) {
    if (isText(manifest.main)) files.push({ field: 'main', path: manifest.main });
    if (Array.isArray(manifest.panels)) manifest.panels.forEach((panel, index) => {
      if (isObject(panel) && isText(panel.entry)) files.push({ field: `panels[${index}].entry`, path: panel.entry });
    });
  }
  return files;
}

// has(path) tells whether the package contains that file.
export function validateReferences(manifest, has) {
  return referencedFiles(manifest)
    .filter(file => !pathProblem(file.path) && !has(file.path))
    .map(file => `${file.field}: file "${file.path}" is not in the package`);
}

// What the install dialog and the index show about a plugin.
export function summarize(manifest) {
  const contributes = {};
  for (const kind of CONTRIBUTION_KINDS) {
    const count = Array.isArray(manifest.contributes?.[kind]) ? manifest.contributes[kind].length : 0;
    if (count) contributes[kind] = count;
  }
  const quote = word => /^[A-Za-z0-9_./:=@%+,-]+$/.test(word) ? word : JSON.stringify(word);
  const commands = [];
  for (const kind of ['agents', 'languageServers']) {
    for (const item of manifest.contributes?.[kind] || []) {
      for (const name of item.commands || []) commands.push([name, ...(item.args || [])].map(quote).join(' '));
    }
  }
  return {
    contributes, commands, code: 'main' in manifest,
    panels: (manifest.panels || []).length,
    permissions: [...(manifest.permissions || [])]
  };
}

// Lists what would go into the package. Files and directories are sorted by path so the result does not depend on the file system.
// skip: absolute paths to leave out (the output directory of pack, when it is inside the plugin directory).
export function collect(directory, { keep = [], skip = [] } = {}) {
  const files = [], directories = [], errors = [];
  const kept = new Set(keep);
  const keeps = relative => kept.has(relative) || [...kept].some(file => file.startsWith(relative + '/'));
  const walk = (absolute, relative) => {
    const names = fs.readdirSync(absolute).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    for (const name of names) {
      const child = path.join(absolute, name), inside = relative ? `${relative}/${name}` : name;
      if (EXCLUDED.includes(name) || skip.includes(child)) continue;
      if (name.startsWith('.') && !keeps(inside)) continue;
      const stat = fs.lstatSync(child);
      if (stat.isSymbolicLink()) errors.push(`${inside}: symbolic links are not allowed`);
      else if (stat.isDirectory()) { directories.push(inside); walk(child, inside); }
      else if (stat.isFile()) files.push({ path: inside, absolute: child, size: stat.size });
      else errors.push(`${inside}: only regular files and directories are allowed`);
    }
  };
  walk(directory, '');
  return { files, directories, errors };
}

// Everything the specification lets us check without the application.
export function validateDirectory(directory, options = {}) {
  const errors = [];
  const file = path.join(directory, MANIFEST);
  let manifest = null, stat = null;
  try { stat = fs.lstatSync(file); } catch { /* reported below */ }
  if (!stat) return { manifest, errors: [`${MANIFEST}: not found in ${directory}`], files: [], directories: [] };
  if (!stat.isFile()) errors.push(`${MANIFEST}: must be a regular file`);
  else if (stat.size > LIMITS.manifest) errors.push(`${MANIFEST}: larger than 256 KiB`);
  else {
    try { manifest = JSON.parse(fs.readFileSync(file, 'utf8')); }
    catch (error) { errors.push(`${MANIFEST}: not valid JSON (${error.message})`); }
  }
  if (manifest !== null) errors.push(...validateManifest(manifest));

  const keep = referencedFiles(manifest).map(item => item.path).filter(item => !pathProblem(item));
  const { files, directories, errors: found } = collect(directory, { keep, skip: options.skip });
  errors.push(...found);
  let total = 0;
  for (const item of files) {
    total += item.size;
    if (item.size > LIMITS.file) errors.push(`${item.path}: larger than 16 MiB`);
  }
  if (total > LIMITS.unpacked) errors.push(`package: files add up to more than 64 MiB`);
  if (files.length + directories.length > LIMITS.entries) {
    errors.push(`package: ${files.length + directories.length} files and directories, the limit is ${LIMITS.entries}`);
  }
  if (manifest !== null) {
    const present = new Set(files.map(item => item.path));
    errors.push(...validateReferences(manifest, item => present.has(item)));
    if (options.tag !== undefined && isText(manifest.version) && options.tag !== 'v' + manifest.version) {
      errors.push(`version: the tag is "${options.tag}" but the manifest says "${manifest.version}"; the tag must be "v${manifest.version}"`);
    }
    if (options.repository !== undefined && isText(manifest.id) && manifest.id.toLowerCase() !== options.repository.toLowerCase()) {
      errors.push(`id: "${manifest.id}" must equal the repository it is released from, "${options.repository}"`);
    }
  }
  return { manifest, errors, files, directories };
}

export function parseArguments(argv, flags) {
  const positional = [], options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const word = argv[index];
    if (!word.startsWith('--')) { positional.push(word); continue; }
    const name = word.slice(2);
    if (!flags.includes(name) || index + 1 >= argv.length) throw Error(`unknown or incomplete option ${word}`);
    options[name] = argv[index += 1];
  }
  return { positional, options };
}

function main(argv) {
  let parsed;
  try { parsed = parseArguments(argv, ['tag', 'repository']); } catch (error) { parsed = { error }; }
  if (parsed.error || parsed.positional.length !== 1) {
    console.error('Usage: node validate.mjs <directory> [--tag v1.2.0] [--repository owner/repo]');
    return 2;
  }
  const directory = path.resolve(parsed.positional[0]);
  const { manifest, errors, files } = validateDirectory(directory, parsed.options);
  if (errors.length) {
    console.error(`${errors.length} problem(s) in ${parsed.positional[0]}:`);
    for (const error of errors) console.error('  ' + error);
    return 1;
  }
  const summary = summarize(manifest);
  const counts = Object.entries(summary.contributes).map(([kind, count]) => `${kind} ${count}`).join(', ') || 'none';
  console.log(`${manifest.id} ${manifest.version} is valid. ${files.length} file(s).`);
  console.log(`  contributes: ${counts}`);
  console.log(`  code: ${summary.code ? 'yes' : 'no'}${summary.panels ? `, panels ${summary.panels}` : ''}`);
  console.log(`  permissions: ${summary.permissions.join(', ') || 'none'}`);
  for (const command of summary.commands) console.log(`  starts: ${command}`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
