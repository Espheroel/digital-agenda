import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { stripTypeScriptTypes } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC_DIR = path.join(ROOT, 'src');
const DIST_DIR = path.join(ROOT, 'dist');

fs.rmSync(DIST_DIR, { recursive: true, force: true });
fs.mkdirSync(DIST_DIR, { recursive: true });

let fileCount = 0;

function copyTree(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const from = path.join(src, entry.name);
    const to = path.join(dst, entry.name);
    if (entry.isDirectory()) {
      copyTree(from, to);
    } else if (entry.name.endsWith('.ts')) {
      const code = fs.readFileSync(from, 'utf8');
      const stripped = stripTypeScriptTypes(code, { mode: 'strip', sourceUrl: from });
      fs.writeFileSync(to.replace(/\.ts$/, '.js'), stripped, 'utf8');
      fileCount += 1;
    } else {
      fs.copyFileSync(from, to);
      fileCount += 1;
    }
  }
}

copyTree(SRC_DIR, DIST_DIR);

// Verify built entrypoint and Vercel serverless handler syntax
execFileSync(process.execPath, ['--check', path.join(DIST_DIR, 'server', 'index.js')], {
  stdio: 'inherit',
});
const vercelEntry = path.join(ROOT, 'api', 'index.js');
if (fs.existsSync(vercelEntry)) {
  execFileSync(process.execPath, ['--check', vercelEntry], { stdio: 'inherit' });
}

const manifest = {
  builtAt: new Date().toISOString(),
  nodeVersion: process.version,
  fileCount,
  entryPoint: 'dist/server/index.js',
};
fs.writeFileSync(path.join(DIST_DIR, 'build-manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');

console.log(`[build] OK — ${fileCount} dosya dist/ içine derlendi.`);
