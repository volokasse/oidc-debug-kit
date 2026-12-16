#!/usr/bin/env node
/**
 * OIDC Debug Kit: optional, READ-ONLY installation check (no dependency, writes nothing).
 *
 *   node verify-install.mjs <root-of-your-angular-project>
 *
 * Checks: Angular >= 17, angular-oauth2-oidc present, the kit folder present, and the two install lines present.
 * Exit code 0 when everything is fine, 1 otherwise.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(process.argv[2] ?? '.');
const problems = [];
const notes = [];

function major(range) {
  const match = /(\d+)\./.exec(String(range ?? '').replace(/^[^\d]*/, ''));
  return match ? Number(match[1]) : undefined;
}

function minor(range) {
  const match = /\d+\.(\d+)/.exec(String(range ?? '').replace(/^[^\d]*/, ''));
  return match ? Number(match[1]) : undefined;
}

function angularStatus(majorVersion, minorVersion) {
  if (majorVersion === 19 && minorVersion === 2) {
    return 'verified (the reference version)';
  }
  if ((majorVersion === 18 && minorVersion === 2) || (majorVersion === 17 && minorVersion === 3)) {
    return 'verified by a fresh-app acceptance (login + diagnostics)';
  }
  return 'untested (verified: 19.2; 18.2 and 17.3 by fresh-app acceptance; 17.0-17.2, 18.0-18.1 and 20+ untested)';
}

function findFiles(directory, predicate, found = []) {
  if (!existsSync(directory)) {
    return found;
  }
  for (const name of readdirSync(directory)) {
    if (name === 'node_modules' || name === 'dist' || name.startsWith('.')) {
      continue;
    }
    const absolute = join(directory, name);
    if (statSync(absolute).isDirectory()) {
      findFiles(absolute, predicate, found);
    } else if (predicate(absolute)) {
      found.push(absolute);
    }
  }
  return found;
}

const packagePath = join(root, 'package.json');
if (!existsSync(packagePath)) {
  console.error(`No package.json in ${root}`);
  process.exit(1);
}
const manifest = JSON.parse(readFileSync(packagePath, 'utf8'));
const dependencies = { ...manifest.devDependencies, ...manifest.dependencies };

const angular = major(dependencies['@angular/core']);
if (angular === undefined) {
  problems.push('@angular/core not found in package.json');
} else if (angular < 17) {
  problems.push(`Angular ${angular} is not supported (17 or more required)`);
} else {
  // The installed version (when readable) is the real one; a package.json range is only a minimum.
  let installed;
  try {
    installed = JSON.parse(readFileSync(join(root, 'node_modules', '@angular', 'core', 'package.json'), 'utf8')).version;
  } catch {
    installed = undefined;
  }
  const declared = installed ?? dependencies['@angular/core'];
  notes.push(`Angular ${installed ?? angular} (${installed ? 'installed' : 'declared ' + dependencies['@angular/core']}): ${angularStatus(major(declared), minor(declared))}`);
}
const oauth = major(dependencies['angular-oauth2-oidc']);
if (oauth === undefined) {
  problems.push('angular-oauth2-oidc not found in package.json');
} else if (oauth < 15) {
  problems.push(`angular-oauth2-oidc ${oauth} is not supported (15 or more required)`);
} else {
  notes.push(`angular-oauth2-oidc ${oauth}`);
}

const kitFiles = findFiles(join(root, 'src'), (file) => /[\\/]oidc-debug-kit[\\/]version\.ts$/.test(file));
if (kitFiles.length === 0) {
  problems.push('folder oidc-debug-kit/ (with version.ts) not found under src/');
} else {
  const version = /OIDC_DEBUG_KIT_VERSION\s*=\s*'([^']+)'/.exec(readFileSync(kitFiles[0], 'utf8'))?.[1];
  notes.push(`kit ${version ?? '?'} found at ${kitFiles[0]}`);
}

const sources = findFiles(join(root, 'src'), (file) => file.endsWith('.ts') && !/[\\/]oidc-debug-kit[\\/]/.test(file) && !file.endsWith('.spec.ts'));
const text = sources.map((file) => readFileSync(file, 'utf8')).join('\n');
if (!/provideOidcDebugKit\s*\(/.test(text)) {
  problems.push('provideOidcDebugKit(...) is not called in your sources (add it to the root providers)');
}
if (!/oidcDebugInterceptor/.test(text)) {
  problems.push('oidcDebugInterceptor is not registered (provideHttpClient(withInterceptors([..., oidcDebugInterceptor])), LAST)');
}

for (const note of notes) {
  console.log(`ok    ${note}`);
}
for (const problem of problems) {
  console.error(`FAIL  ${problem}`);
}
process.exit(problems.length === 0 ? 0 : 1);
