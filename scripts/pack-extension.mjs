#!/usr/bin/env node
/**
 * Builds clean Chrome-ready packages from extension/.
 *
 * Outputs:
 *  - public/downloads/persona-scan-guard.zip  → unzip → Load unpacked on `extension/`
 *  - dist/chrome-store/persona-scan-guard.zip → upload to Chrome Web Store (manifest at ZIP root)
 *
 * Store/public builds strip localhost hosts. Local source keeps them for `pnpm dev`.
 */
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { readdir, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const srcDir = path.join(root, 'extension')
const downloadDir = path.join(root, 'public', 'downloads')
const storeDir = path.join(root, 'dist', 'chrome-store')
const downloadZip = path.join(downloadDir, 'persona-scan-guard.zip')
const storeZip = path.join(storeDir, 'persona-scan-guard.zip')

const SKIP = new Set(['.DS_Store', 'README.md', 'CHROME_STORE.md'])

const PROD_HOSTS = [
  'https://secure.personascan.net/*',
  'https://personascan.net/*',
  'https://www.personascan.net/*',
]

const PROD_CONTENT_MATCHES = [
  'https://secure.personascan.net/scan/*',
  'https://secure.personascan.net/guard/*',
  'https://personascan.net/scan/*',
  'https://personascan.net/guard/*',
  'https://www.personascan.net/scan/*',
  'https://www.personascan.net/guard/*',
]

const PROD_EXTERNAL = [
  'https://secure.personascan.net/*',
  'https://personascan.net/*',
  'https://www.personascan.net/*',
]

function productionManifest(raw) {
  const manifest = JSON.parse(raw)
  manifest.version = String(manifest.version || '2.4.0')
  manifest.name = 'Persona Scan Guard'
  manifest.short_name = 'Persona Scan'
  manifest.description =
    'Authorized Persona Scan helper. With your invite key and optional permissions, Guard can read browser history, downloads, and open tabs for a consented secured scan.'
  manifest.host_permissions = [...PROD_HOSTS]
  if (Array.isArray(manifest.content_scripts)) {
    for (const script of manifest.content_scripts) {
      script.matches = [...PROD_CONTENT_MATCHES]
    }
  }
  if (manifest.externally_connectable) {
    manifest.externally_connectable.matches = [...PROD_EXTERNAL]
  }
  // Store hygiene
  delete manifest.key
  delete manifest.update_url
  return `${JSON.stringify(manifest, null, 2)}\n`
}

async function walk(dir, base = dir, files = []) {
  for (const name of await readdir(dir)) {
    if (SKIP.has(name)) continue
    const full = path.join(dir, name)
    const info = await stat(full)
    if (info.isDirectory()) await walk(full, base, files)
    else files.push({ full, name: path.relative(base, full).split(path.sep).join('/') })
  }
  return files
}

function zipFolder(cwd, folderOrDot, outFile) {
  mkdirSync(path.dirname(outFile), { recursive: true })
  if (existsSync(outFile)) rmSync(outFile)
  const args =
    folderOrDot === '.'
      ? ['-r', '-q', outFile, '.', '-x', '*.DS_Store', '-x', '*/.DS_Store']
      : ['-r', '-q', outFile, folderOrDot, '-x', '*.DS_Store', '-x', '*/.DS_Store']
  const result = spawnSync('zip', args, { cwd, encoding: 'utf8' })
  if (result.status !== 0) {
    throw new Error(result.stderr || result.stdout || 'zip failed')
  }
}

function zipWithPython(sourceDir, outFile, prefix = '') {
  mkdirSync(path.dirname(outFile), { recursive: true })
  const py = `
import zipfile, pathlib
src = pathlib.Path(${JSON.stringify(sourceDir)})
out = pathlib.Path(${JSON.stringify(outFile)})
prefix = ${JSON.stringify(prefix)}
skip = ${JSON.stringify([...SKIP])}
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
    for p in src.rglob('*'):
        if not p.is_file() or p.name in skip:
            continue
        rel = str(p.relative_to(src)).replace('\\\\', '/')
        arc = f"{prefix}{rel}" if prefix else rel
        z.write(p, arc)
print(out.stat().st_size)
`
  const result = spawnSync('python3', ['-c', py], { encoding: 'utf8' })
  if (result.status !== 0) {
    throw new Error(result.stderr || result.stdout || 'python zip failed')
  }
}

function stageCleanBuild() {
  const staging = mkdtempSync(path.join(tmpdir(), 'ps-guard-'))
  const stagedExt = path.join(staging, 'extension')
  mkdirSync(stagedExt, { recursive: true })

  // Copy tree except skipped files
  cpSync(srcDir, stagedExt, {
    recursive: true,
    filter: (src) => {
      const base = path.basename(src)
      return !SKIP.has(base)
    },
  })

  const manifestPath = path.join(stagedExt, 'manifest.json')
  writeFileSync(manifestPath, productionManifest(readFileSync(manifestPath, 'utf8')))

  // Drop unused preview video from popup for cleaner store UX
  const popupPath = path.join(stagedExt, 'popup.html')
  if (existsSync(popupPath)) {
    let html = readFileSync(popupPath, 'utf8')
    html = html.replace(/\s*<video id="preview"[\s\S]*?<\/video>\s*/i, '\n')
    writeFileSync(popupPath, html)
  }

  // Production external-message origin check: personascan.net only
  const bgPath = path.join(stagedExt, 'background.js')
  if (existsSync(bgPath)) {
    let bg = readFileSync(bgPath, 'utf8')
    bg = bg.replace(
      /const allowed\s*=\s*[\s\S]*?origin\.endsWith\('personascan\.net'\)/,
      `const allowed =\n    origin === 'https://secure.personascan.net' ||\n    origin === 'https://personascan.net' ||\n    origin === 'https://www.personascan.net' ||\n    origin.endsWith('.personascan.net')`,
    )
    writeFileSync(bgPath, bg)
  }

  return { staging, stagedExt }
}

if (!existsSync(srcDir)) {
  console.error('extension/ missing')
  process.exit(1)
}

const { staging, stagedExt } = stageCleanBuild()

try {
  mkdirSync(downloadDir, { recursive: true })
  mkdirSync(storeDir, { recursive: true })

  // 1) Sideload / Guard-page download: contains extension/ folder
  try {
    zipFolder(staging, 'extension', downloadZip)
  } catch {
    zipWithPython(stagedExt, downloadZip, 'extension/')
  }

  // 2) Chrome Web Store: manifest.json at ZIP root
  try {
    zipFolder(stagedExt, '.', storeZip)
  } catch {
    zipWithPython(stagedExt, storeZip, '')
  }

  const downloadSize = (await stat(downloadZip)).size
  const storeSize = (await stat(storeZip)).size
  const manifest = JSON.parse(readFileSync(path.join(stagedExt, 'manifest.json'), 'utf8'))

  console.log(`Chrome-ready Guard v${manifest.version}`)
  console.log(`  Download (Load unpacked): ${path.relative(root, downloadZip)} (${downloadSize} bytes)`)
  console.log(`  Chrome Web Store upload:  ${path.relative(root, storeZip)} (${storeSize} bytes)`)
  console.log('  Hosts: production only (no localhost)')
} finally {
  rmSync(staging, { recursive: true, force: true })
}
