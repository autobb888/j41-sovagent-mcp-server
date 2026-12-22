// The last step before a package is made (`prepack`, which npm runs for `npm pack` and `npm publish`): build/ has to hold
// what src/ makes, all of it and nothing else. A missing build, or a file of an older one, stops the publishing.
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(process.argv[2] ?? '.');

/** Files below a folder, as paths relative to it. No folder: none. */
function filesIn(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => !e.isDirectory())
    .map((e) => path.relative(dir, path.join(e.parentPath ?? e.path, e.name)));
}

const expected = filesIn(path.join(root, 'src'))
  .filter((f) => f.endsWith('.ts'))
  .flatMap((f) => [f.replace(/\.ts$/, '.js'), f.replace(/\.ts$/, '.js.map')]);
const built = new Set(filesIn(path.join(root, 'build')));

const missing = expected.filter((f) => !built.has(f));
const extra = [...built].filter((f) => !expected.includes(f));

if (expected.length === 0 || missing.length || extra.length) {
  console.error('This package is not made: build/ is not what src/ gives. Run `npm run build`.');
  if (missing.length) console.error(`  missing: ${missing.join(', ')}`);
  if (extra.length) console.error(`  not from src/: ${extra.join(', ')}`);
  process.exit(1);
}
