import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const errors = [];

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

const sourceFiles = [
  ...collectFiles(path.join(ROOT, 'api'), ['.js', '.mjs']),
  ...collectFiles(path.join(ROOT, 'src'), ['.js', '.mjs']),
  ...collectFiles(path.join(ROOT, 'scripts'), ['.js', '.mjs']),
  ...collectFiles(path.join(ROOT, 'tests'), ['.js', '.mjs']),
];

const importRegex = /(?:import|export)\s+(?:[\s\S]*?\s+from\s+)?['"](\.\.?\/[^'"]+)['"]/g;

for (const file of sourceFiles) {
  const content = fs.readFileSync(file, 'utf8');
  const rel = path.relative(ROOT, file);

  // Relative import resolution
  let match;
  while ((match = importRegex.exec(content)) !== null) {
    const spec = match[1];
    const resolved = path.resolve(path.dirname(file), spec);
    if (!fs.existsSync(resolved)) {
      errors.push(`${rel}: unresolved import "${spec}"`);
    }
  }

  // Hygiene rules (skip lint script itself when matching literal patterns)
  if (rel !== path.join('scripts', 'lint.mjs')) {
    if (/\bdebugger\s*;/.test(content)) {
      errors.push(`${rel}: contains debugger statement`);
    }
    if (/\beval\s*\(/.test(content)) {
      errors.push(`${rel}: contains eval() call`);
    }
  }
}

// Security boundary check: no backend secrets in UI bundle
const uiFiles = collectFiles(path.join(ROOT, 'src', 'ui'), ['.js', '.html', '.css']);
const forbiddenUiTokens = [
  'GOOGLE_CLIENT_SECRET',
  'GOOGLE_REFRESH_TOKEN',
  'GOOGLE_OAUTH_CLIENT_SECRET',
  'GOOGLE_OAUTH_REFRESH_TOKEN',
  'refresh_token',
  'GOOGLE_SERVICE_ACCOUNT',
  'SUPABASE_SECRET_KEY',
  'SUPABASE_SERVICE_ROLE_KEY',
  'DATABASE_URL',
  'private_key',
  'SESSION_SECRET',
];
for (const file of uiFiles) {
  const content = fs.readFileSync(file, 'utf8');
  const rel = path.relative(ROOT, file);
  for (const token of forbiddenUiTokens) {
    if (content.includes(token)) {
      errors.push(`${rel}: forbidden secret token "${token}" found in frontend`);
    }
  }
}

// Config & ignore checks
const gitignore = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8');
if (!gitignore.includes('.env.local')) errors.push('.gitignore must ignore .env.local');
if (!/^\.env\s*$/m.test(gitignore)) errors.push('.gitignore must ignore .env');
if (!gitignore.includes('.vercel')) errors.push('.gitignore must ignore .vercel');

const envExample = fs.readFileSync(path.join(ROOT, '.env.example'), 'utf8');
for (const key of [
  'GOOGLE_CLIENT_ID',
  'GOOGLE_CLIENT_SECRET',
  'GOOGLE_REDIRECT_URI',
  'DRIVE_ROOT_FOLDER_ID',
]) {
  if (!envExample.includes(key)) {
    errors.push(`.env.example must define ${key}`);
  }
}

if (errors.length > 0) {
  console.error('[lint] FAILED:\n' + errors.map((e) => `  - ${e}`).join('\n'));
  process.exit(1);
}

console.log(`[lint] OK — ${sourceFiles.length} kaynak dosya, ${uiFiles.length} UI dosyası, .gitignore ve .env.example doğrulandı.`);
