import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const rootDir = process.cwd();
const distDir = path.join(rootDir, 'dist');
const bundleZip = path.join(distDir, 'bundle.zip');
const manifestPath = path.join(distDir, 'update.json');
const repoUrl = 'https://github.com/LMQ-Star/usc-campus-app.git';

if (!fs.existsSync(path.join(distDir, 'index.html'))) {
  throw new Error('dist/index.html 不存在，请先运行 npm run build');
}

if (fs.existsSync(bundleZip)) {
  fs.unlinkSync(bundleZip);
}

// Package dist/ with forward-slash paths so iOS/Android CapacitorUpdater extracts cleanly.
if (process.platform === 'win32') {
  const psScript = [
    'Add-Type -AssemblyName System.IO.Compression',
    'Add-Type -AssemblyName System.IO.Compression.FileSystem',
    `$dist = '${distDir.replace(/'/g, "''")}'`,
    `$out = '${bundleZip.replace(/'/g, "''")}'`,
    "$zip = [System.IO.Compression.ZipFile]::Open($out, 'Create')",
    'try {',
    '  Get-ChildItem -Path $dist -Recurse -File | Where-Object { $_.FullName -ne $out } | ForEach-Object {',
    '    $rel = $_.FullName.Substring($dist.Length + 1).Replace("\\", "/")',
    '    [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $_.FullName, $rel) | Out-Null',
    '  }',
    '} finally { $zip.Dispose() }',
  ].join('; ');
  execFileSync('powershell', ['-NoProfile', '-Command', psScript], { stdio: 'inherit' });
} else {
  execFileSync('zip', ['-qry', 'bundle.zip', '.', '-x', 'bundle.zip'], {
    cwd: distDir,
    stdio: 'inherit',
  });
}

let commit = 'local';
try {
  commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: rootDir, encoding: 'utf8' }).trim();
} catch {
  // Ignore when git is unavailable.
}

const { createHash } = await import('node:crypto');
const bundlePath = manifestPath.replace(/[^/\\]+$/, 'bundle.zip');
const sha256 = createHash('sha256').update(fs.readFileSync(bundlePath)).digest('hex');
const patch = Math.max(1, Math.floor(Date.now() / 1000) - 1767225600);
const version = `1.0.${patch}`;
fs.writeFileSync(
  manifestPath,
  JSON.stringify(
    {
      version,
      url: 'https://lmq-star.github.io/usc-campus-app/bundle.zip',
      sha256,
      builtAt: new Date().toISOString(),
      commit,
    },
    null,
    2
  )
);

const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'usc-gh-pages-'));
const explicitProxy = (
  process.env.GIT_PROXY ||
  process.env.HTTPS_PROXY ||
  process.env.https_proxy ||
  process.env.HTTP_PROXY ||
  process.env.http_proxy ||
  ''
).trim();
const gitEnv = {
  ...process.env,
  HTTP_PROXY: explicitProxy,
  HTTPS_PROXY: explicitProxy,
  http_proxy: explicitProxy,
  https_proxy: explicitProxy,
};

try {
  fs.cpSync(distDir, stageDir, { recursive: true });
  fs.writeFileSync(path.join(stageDir, '.nojekyll'), '');

  const runGit = (args) =>
    execFileSync('git', args, { cwd: stageDir, env: gitEnv, stdio: 'inherit' });

  runGit(['init']);
  runGit(['config', 'user.name', 'LMQ-Star']);
  runGit(['config', 'user.email', 'LMQ-Star@users.noreply.github.com']);
  runGit(['checkout', '-B', 'gh-pages']);
  runGit(['add', '-A']);
  runGit(['commit', '-m', `deploy: OTA + PWA v${version}`]);
  runGit([
    '-c',
    `http.proxy=${explicitProxy}`,
    '-c',
    `https.proxy=${explicitProxy}`,
    'push',
    '--force',
    repoUrl,
    'gh-pages',
  ]);
  console.log(`\n✅ 已发布 v${version} 至 https://lmq-star.github.io/usc-campus-app/`);
} finally {
  fs.rmSync(stageDir, { recursive: true, force: true });
}
