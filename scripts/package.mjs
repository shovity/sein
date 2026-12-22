// Prepare a Chrome Web Store upload: checks, production build, and release/sein-<version>.zip of app/.
//
//   yarn package                 every check, then the zip
//   yarn package --allow-dirty   also with uncommitted changes (the zip is then not a commit: never upload it)
//   yarn package --force         overwrite an existing zip of this version
//   yarn package --skip-tests    leave out lint and tests (a quick zip to try by hand)
//
// It fails, and writes no zip, when something would get the item rejected or ship the wrong code: versions of
// manifest.json and package.json differ, the version is already tagged (v<version>), the committed bundles are not
// the production build of src/, or app/ has remotely hosted code (MV3 policy, "Blue Argon").
import { execSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { crc32, deflateRawSync } from 'node:zlib'

const ROOT = join(import.meta.dirname, '..')
const APP = join(ROOT, 'app')
const RELEASE = join(ROOT, 'release')
const args = new Set(process.argv.slice(2))
const allowDirty = args.has('--allow-dirty')
const force = args.has('--force')
const skipTests = args.has('--skip-tests')

const errors = []
const warnings = []
const step = (text) => console.log(`\n\x1b[1m▸ ${text}\x1b[0m`)
const ok = (text) => console.log(`  \x1b[32m✓\x1b[0m ${text}`)
const fail = (text) => errors.push(text) && console.log(`  \x1b[31m✗ ${text}\x1b[0m`)
const warn = (text) => warnings.push(text) && console.log(`  \x1b[33m! ${text}\x1b[0m`)
const sh = (cmd, opts = {}) => execSync(cmd, { cwd: ROOT, encoding: 'utf8', stdio: 'pipe', ...opts }).trim()
const run = (cmd) => execSync(cmd, { cwd: ROOT, stdio: 'inherit' })
const stop = () => {
  console.log(`\n\x1b[31m${errors.length} problem(s), no zip written:\x1b[0m`)
  errors.forEach((e) => console.log(`  - ${e}`))
  process.exit(1)
}

const files = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    return entry.isDirectory() ? files(path) : [path]
  })

// --- Version ---------------------------------------------------------------------------------------------------

step('Version')
const manifest = JSON.parse(readFileSync(join(APP, 'manifest.json'), 'utf8'))
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
const version = manifest.version

if (!/^\d+(\.\d+){0,3}$/.test(version)) {
  fail(`manifest version "${version}" is not 1 to 4 dot-separated integers`)
}

if (pkg.version !== version) {
  fail(`package.json version ${pkg.version} differs from manifest.json ${version}`)
}

const tags = sh('git tag --list "v*"').split('\n').filter(Boolean)

if (tags.includes(`v${version}`)) {
  fail(`v${version} is already tagged (released): bump the version in app/manifest.json and package.json`)
}

const newer = (a, b) => {
  const pa = a.split('.').map(Number)
  const pb = b.split('.').map(Number)
  for (let i = 0; i < 4; i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0)
  }
  return false
}
const last = tags.map((t) => t.slice(1)).reduce((max, v) => (!max || newer(v, max) ? v : max), null)

if (last && !newer(version, last)) {
  fail(`version ${version} is not newer than the last release v${last}`)
}

const zipPath = join(RELEASE, `sein-${version}.zip`)

if (existsSync(zipPath) && !force) {
  fail(`${relative(ROOT, zipPath)} exists: bump the version, or pass --force to overwrite it`)
}

if (!errors.length) ok(`${version}${last ? ` (last release v${last})` : ''}`)

// --- Manifest --------------------------------------------------------------------------------------------------

step('Manifest')

if (manifest.manifest_version !== 3) fail('manifest_version is not 3')
if (!manifest.description) fail('manifest has no description')
else if (manifest.description.length > 132) fail(`description is ${manifest.description.length} chars (max 132)`)
else ok(`description ${manifest.description.length}/132 chars`)

for (const [size, path] of Object.entries(manifest.icons || {})) {
  if (!existsSync(join(APP, path))) fail(`icon ${size} missing: ${path}`)
}

if (!manifest.icons?.['128']) fail('no 128px icon')

const csp = JSON.stringify(manifest.content_security_policy || '')

if (/https?:|unsafe-eval|wasm-unsafe-eval|\*/.test(csp)) {
  fail(`content_security_policy allows remote or eval code: ${csp}`)
}

ok(`permissions: ${(manifest.permissions || []).join(', ') || 'none'}`)

if (manifest.host_permissions?.length) warn(`host_permissions: ${manifest.host_permissions.join(', ')}`)

// --- Git -------------------------------------------------------------------------------------------------------

step('Git')
const dirty = sh('git status --porcelain')

if (dirty) {
  const report = allowDirty ? warn : fail
  report(`uncommitted changes:\n${dirty.replace(/^/gm, '      ')}`)
} else {
  ok('working tree clean')
}

const commit = sh('git rev-parse --short HEAD')
const committedAt = new Date(sh('git log -1 --format=%cI'))
ok(`HEAD ${commit} (${sh('git log -1 --format=%s')})`)

// --- Lint, tests, build ----------------------------------------------------------------------------------------

if (errors.length) stop()

if (skipTests) {
  step('Lint and tests')
  warn('skipped (--skip-tests)')
} else {
  step('Lint')
  run('yarn -s eslint .')
  ok('eslint')

  step('Tests')
  run('yarn -s vitest run')
  ok('vitest')
}

step('Production build')
run('yarn -s webpack --mode=production')
const stale = sh('git status --porcelain app/js')

if (stale && !dirty) {
  fail('the committed bundles in app/js are not the production build of src/: commit the rebuilt bundles')
} else if (stale) {
  warn('bundles in app/js changed with the build (uncommitted)')
} else {
  ok('bundles match the committed ones')
}

// --- Remote code (MV3) -----------------------------------------------------------------------------------------

step('Remote code check (Manifest V3)')
const all = files(APP).filter((path) => !/(^|[\\/])\.DS_Store$|Thumbs\.db$/.test(path))
const code = all.filter((path) => /\.(js|mjs|html|css|json)$/.test(path))

const FORBIDDEN = [
  [/<script[^>]*\ssrc\s*=\s*["']?(https?:)?\/\//i, 'a <script> loaded from another origin'],
  [/<link[^>]*\shref\s*=\s*["']?(https?:)?\/\//i, 'a <link> loaded from another origin'],
  [/\beval\s*\(/, 'eval()'],
  [/\bnew\s+Function\s*\(/, 'new Function()'],
  [/\bimportScripts\s*\(/, 'importScripts()'],
  [/\bimport\s*\(\s*["'`](https?:)?\/\//, 'import() of a remote module'],
  [/\bset(Timeout|Interval)\s*\(\s*["'`]/, 'setTimeout/setInterval with a string'],
  [/@import\s+(url\()?["']?(https?:)?\/\//i, 'a CSS @import from another origin'],
  [/createElement\(\s*["'`]script["'`]/, 'a script element created at run time'],
]

let found = 0

for (const path of code) {
  const text = readFileSync(path, 'utf8')

  for (const [regex, what] of FORBIDDEN) {
    const match = text.match(regex)

    if (match) {
      found++
      const at = match.index
      fail(`${relative(APP, path)}: ${what}: …${text.slice(Math.max(0, at - 40), at + 60).replace(/\s+/g, ' ')}…`)
    }
  }

  const urls = [...new Set(text.match(/https?:\/\/[a-z0-9][^\s"'`)<>\\]*/gi) || [])]

  for (const url of urls) {
    warn(`${relative(APP, path)} mentions ${url}: make sure it is not code`)
  }
}

if (!found) ok(`no remote code in ${code.length} files`)

// --- Zip -------------------------------------------------------------------------------------------------------

if (errors.length) stop()

step('Zip')

// DOS date and time of the HEAD commit, so the same commit gives the same zip.
const dosTime = (d) => ({
  time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
  date: ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
})

const zip = (entries, when) => {
  const { time, date } = dosTime(when)
  const parts = []
  const central = []
  let offset = 0

  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, 'utf8')
    const crc = crc32(data)
    let body = deflateRawSync(data, { level: 9 })
    let method = 8

    if (body.length >= data.length) {
      body = data
      method = 0
    }

    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x0800, 6) // names are UTF-8
    local.writeUInt16LE(method, 8)
    local.writeUInt16LE(time, 10)
    local.writeUInt16LE(date, 12)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(body.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(nameBuf.length, 26)
    parts.push(local, nameBuf, body)

    const entry = Buffer.alloc(46)
    entry.writeUInt32LE(0x02014b50, 0)
    entry.writeUInt16LE(20, 4)
    entry.writeUInt16LE(20, 6)
    entry.writeUInt16LE(0x0800, 8)
    entry.writeUInt16LE(method, 10)
    entry.writeUInt16LE(time, 12)
    entry.writeUInt16LE(date, 14)
    entry.writeUInt32LE(crc, 16)
    entry.writeUInt32LE(body.length, 20)
    entry.writeUInt32LE(data.length, 24)
    entry.writeUInt16LE(nameBuf.length, 28)
    entry.writeUInt32LE(offset, 42)
    central.push(entry, nameBuf)

    offset += local.length + nameBuf.length + body.length
  }

  const dir = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(dir.length, 12)
  end.writeUInt32LE(offset, 16)

  return Buffer.concat([...parts, dir, end])
}

const entries = all
  .map((path) => ({ name: relative(APP, path).split(sep).join('/'), data: readFileSync(path) }))
  .sort((a, b) => a.name.localeCompare(b.name))

mkdirSync(RELEASE, { recursive: true })
const out = zip(entries, committedAt)
writeFileSync(zipPath, out)

const mb = (bytes) => `${(bytes / 1024 / 1024).toFixed(2)} MB`
const raw = entries.reduce((sum, e) => sum + e.data.length, 0)
ok(`${relative(ROOT, zipPath)}: ${entries.length} files, ${mb(raw)} -> ${mb(statSync(zipPath).size)}`)
ok(`sha256 ${createHash('sha256').update(out).digest('hex')}`)

const big = entries.filter((e) => e.data.length > 2 * 1024 * 1024)
big.forEach((e) => console.log(`    ${e.name} ${mb(e.data.length)}`))

console.log(
  `\n\x1b[32mReady:\x1b[0m ${relative(ROOT, zipPath)} (v${version}, ${commit}${
    dirty ? ', DIRTY: do not upload' : ''
  })` +
    `${warnings.length ? `, ${warnings.length} warning(s)` : ''}` +
    `\nAfter uploading: git tag v${version} ${commit}`,
)
