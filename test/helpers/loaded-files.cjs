'use strict';
// Writes down each file that a program loads, in the file that LOADED_FILES names: what is imported, and what is required.
const fs = require('node:fs');
const Module = require('node:module');

const list = process.env.LOADED_FILES;
if (list) {
  fs.writeFileSync(list, '');
  const load = Module._load;
  Module._load = function noted(request, parent, ...rest) {
    try { fs.appendFileSync(list, `${Module._resolveFilename(request, parent)}\n`); } catch { /* it fails below, as it would without this */ }
    return load.call(this, request, parent, ...rest);
  };
  // `import` goes through a loader of its own, in a thread of its own.
  const hooks = `import fs from 'node:fs';
    export async function load(url, context, next) { if (url.startsWith('file:')) fs.appendFileSync(${JSON.stringify(list)}, url.split('?')[0] + '\\n'); return next(url, context); }`;
  Module.register(`data:text/javascript,${encodeURIComponent(hooks)}`);
}
