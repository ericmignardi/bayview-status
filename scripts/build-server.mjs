// `npm run build` (second half): bundles the API and the worker into one plain-JavaScript
// file each, so production runs with `node` instead of a TypeScript loader.
//
// The workspace packages (@bayview/core, db, shared) are TypeScript source, so they're
// bundled in. Every other package stays an `import` from node_modules: native modules
// (argon2), Prisma's runtime and the rest.
//
// It also writes dist/runtime/package.json: exactly the packages the bundles import, at
// the versions installed here. The Docker runtime image installs only those, instead of
// every workspace's dependencies (which would drag in the Prisma CLI, React, TypeScript…).
// dist/setup/package.json pins the Prisma CLI, which only the setup container needs.
import { build } from 'esbuild';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { builtinModules } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const builtins = new Set(builtinModules);
const isBuiltin = (p) => p.startsWith('node:') || builtins.has(p.split('/')[0]);

/** Bundle @bayview/* and relative imports; leave every other bare import external. */
const externalDependencies = {
  name: 'external-dependencies',
  setup(b) {
    b.onResolve({ filter: /^[^./]/ }, (args) => {
      if (args.path.startsWith('@bayview/')) return undefined;
      return { path: args.path, external: true };
    });
  },
};

const targets = [
  { entry: 'apps/api/src/server.ts', outfile: 'apps/api/dist/server.mjs' },
  { entry: 'apps/worker/src/index.ts', outfile: 'apps/worker/dist/index.mjs' },
  // Run once by the demo's setup container, after `prisma migrate deploy`.
  { entry: 'packages/db/src/seed-demo.ts', outfile: 'packages/db/dist/seed-demo.mjs' },
];

/** "@prisma/client/runtime/client" → "@prisma/client"; "pg" → "pg". */
const packageName = (spec) =>
  spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0];

/**
 * The version Node would load for `name` when imported from `importer` (a path relative to
 * the repo root): the nearest node_modules walking up from that file, as Node resolves it.
 * A workspace can have its own copy (the worker's p-limit 7 isn't the hoisted p-limit 3).
 */
function installedVersion(name, importer) {
  let dir = path.dirname(path.join(root, importer));
  for (;;) {
    const file = path.join(dir, 'node_modules', name, 'package.json');
    if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8')).version;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  throw new Error(`${name} is imported by ${importer} but isn't installed`);
}

/** package name → version, from every bundled file's external imports. */
const externals = new Map();
for (const { entry, outfile } of targets) {
  await rm(new URL(`../${outfile}`, import.meta.url), { force: true });
  const started = Date.now();
  const result = await build({
    absWorkingDir: root,
    entryPoints: [entry],
    outfile,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node24',
    sourcemap: true,
    // Stack traces point at the TypeScript source.
    sourcesContent: false,
    metafile: true,
    plugins: [externalDependencies],
    logLevel: 'warning',
  });
  for (const [importer, input] of Object.entries(result.metafile.inputs)) {
    for (const imp of input.imports) {
      if (!imp.external || isBuiltin(imp.path)) continue;
      const name = packageName(imp.path);
      const version = installedVersion(name, importer);
      const seen = externals.get(name);
      if (seen && seen !== version) {
        throw new Error(`${name} is imported at two versions (${seen}, ${version})`);
      }
      externals.set(name, version);
    }
  }
  console.log(`built ${outfile} in ${Date.now() - started} ms`);
}

const dependencies = Object.fromEntries([...externals].sort(([a], [b]) => a.localeCompare(b)));
await mkdir(new URL('../dist/runtime/', import.meta.url), { recursive: true });
await writeFile(
  new URL('../dist/runtime/package.json', import.meta.url),
  `${JSON.stringify({ name: 'bayview-status-runtime', private: true, type: 'module', dependencies }, null, 2)}\n`,
);
console.log(`wrote dist/runtime/package.json (${externals.size} runtime dependencies)`);

const prismaVersion = installedVersion('prisma', 'packages/db/package.json');
await mkdir(new URL('../dist/setup/', import.meta.url), { recursive: true });
await writeFile(
  new URL('../dist/setup/package.json', import.meta.url),
  `${JSON.stringify({ name: 'bayview-status-setup', private: true, type: 'module', dependencies: { prisma: prismaVersion } }, null, 2)}\n`,
);
console.log(`wrote dist/setup/package.json (prisma ${prismaVersion})`);
