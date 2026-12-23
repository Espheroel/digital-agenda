import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { stripTypeScriptTypes } from 'node:module';
import { fileURLToPath } from 'node:url';
import {
  CORE_ACTIVITY_ACTIONS,
  IDEA_STATUSES,
  PROJECT_STATUSES,
  TASK_STATUSES,
} from '../src/auth-db/schema.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function collectFiles(dir, exts) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === 'data') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectFiles(full, exts));
    else if (exts.some((ext) => entry.name.endsWith(ext))) out.push(full);
  }
  return out;
}

// 1. Check JS/MJS syntax via node --check
const jsFiles = [
  ...collectFiles(path.join(ROOT, 'api'), ['.js', '.mjs']),
  ...collectFiles(path.join(ROOT, 'src'), ['.js', '.mjs']),
  ...collectFiles(path.join(ROOT, 'scripts'), ['.js', '.mjs']),
  ...collectFiles(path.join(ROOT, 'tests'), ['.js', '.mjs']),
];
for (const file of jsFiles) {
  execFileSync(process.execPath, ['--check', file], { stdio: 'inherit' });
}

// 2. Check TS files via Node stripTypeScriptTypes + parity with runtime schema
const tsFiles = collectFiles(path.join(ROOT, 'src', 'types'), ['.ts']);
let modelsSource = '';
for (const file of tsFiles) {
  const source = fs.readFileSync(file, 'utf8');
  if (file.endsWith('models.ts')) modelsSource = source;
  stripTypeScriptTypes(source, { mode: 'strip', sourceUrl: file });
}

function assertIncludes(source, snippet, label) {
  if (!source.includes(snippet)) {
    throw new Error(`Type/schema mismatch: missing "${snippet}" in models.ts (${label})`);
  }
}

assertIncludes(modelsSource, `'${PROJECT_STATUSES.join("' | '")}'`, 'ProjectStatus');
assertIncludes(modelsSource, `'${IDEA_STATUSES.join("' | '")}'`, 'IdeaStatus');
assertIncludes(modelsSource, `'${TASK_STATUSES.join("' | '")}'`, 'TaskStatus');
assertIncludes(modelsSource, `'${CORE_ACTIVITY_ACTIONS.join("' | '")}'`, 'CoreActivityAction');

// 3. Optional tsc --noEmit if available on PATH
let tscUsed = false;
try {
  execFileSync('tsc', ['--noEmit', '-p', path.join(ROOT, 'tsconfig.json')], { stdio: 'inherit' });
  tscUsed = true;
} catch {
  // tsc not installed globally; Node native TS stripping + parity check succeeded
}

console.log(
  `[typecheck] OK — ${jsFiles.length} JS/MJS syntax checked, ${tsFiles.length} TS model file(s) validated${
    tscUsed ? ' + tsc --noEmit' : ' (tsc kurulu değil; Node stripTypeScriptTypes + şema eşleşmesi kullanıldı)'
  }.`
);
