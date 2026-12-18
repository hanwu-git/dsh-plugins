// Release readiness check for a plugin being added to the market index.
//
// Verifies the four things a published bundle needs and that a local `link:`
// install never exercises: the icon the index references exists, the bundle
// patch declares no machine-specific path, the detail document named by the
// locale is actually shipped, and engines/peerDependencies parse.
const fs = require('node:fs')
const path = require('node:path')

const ROOT = 'D:\\obj\\dsh-mod-sel'
const DIR = process.argv[2] || 'verify-new'

let pass = 0, fail = 0
function check(name, ok, detail) {
  if (ok) { pass++; console.log('PASS ' + name + (detail ? ' :: ' + detail : '')) }
  else { fail++; console.log('FAIL ' + name + (detail ? ' :: ' + detail : '')) }
}

const pkgPath = path.join(ROOT, 'packages', DIR, 'package.json')
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8').replace(/^\uFEFF/, ''))

// 1. icon referenced by the index
const iconRel = `icons/${DIR}.svg`
const iconPath = path.join(ROOT, iconRel)
check('index icon exists', fs.existsSync(iconPath), iconRel)
if (fs.existsSync(iconPath)) {
  const svg = fs.readFileSync(iconPath, 'utf8')
  check('icon is valid svg', /^<svg[\s>]/.test(svg.trim()) && svg.includes('</svg>'))
  check('icon declares a viewBox', /viewBox="[^"]+"/.test(svg))
}

// 2. bundle patch must not embed one machine's absolute path
const patchRel = pkg.dsh?.bundle?.patch
check('declares dsh.bundle.patch', typeof patchRel === 'string', String(patchRel))
if (patchRel) {
  const patchPath = path.join(ROOT, 'packages', DIR, patchRel)
  check('patch file exists', fs.existsSync(patchPath), patchRel)
  if (fs.existsSync(patchPath)) {
    const patch = fs.readFileSync(patchPath, 'utf8')
    // A drive letter or a POSIX absolute path in shipped config is machine-specific.
    const hardcoded = /[A-Za-z]:\\\\|[A-Za-z]:\\[^\\]|\/(home|Users)\//.test(patch)
    check('patch has no machine-specific absolute path', !hardcoded, hardcoded ? 'found a hardcoded path' : 'clean')
    check('patch names the package', patch.includes(pkg.name), pkg.name)
  }
}

// 3. locale meta.detail must be shipped by `files`
const zhPath = path.join(ROOT, 'packages', DIR, 'locale', 'zh.json')
const enPath = path.join(ROOT, 'packages', DIR, 'locale', 'en.json')
for (const [label, p] of [['zh', zhPath], ['en', enPath]]) {
  check(`locale/${label}.json exists`, fs.existsSync(p), '')
  if (!fs.existsSync(p)) continue
  const loc = JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''))
  check(`locale/${label} has meta.title`, typeof loc.meta?.title === 'string' && loc.meta.title.length > 0, loc.meta?.title)
  check(`locale/${label} has meta.description`, typeof loc.meta?.description === 'string' && loc.meta.description.length > 0)
  const detail = loc.meta?.detail
  if (typeof detail === 'string' && detail) {
    const detailPath = path.join(ROOT, 'packages', DIR, detail)
    check(`locale/${label} detail file exists`, fs.existsSync(detailPath), detail)
    // npm `files` uses directory prefixes; `docs/DETAIL.md` is covered by `docs`.
    const files = pkg.files || []
    const covered = files.some(f => detail === f || detail.startsWith(f.replace(/\/$/, '') + '/') || f === 'docs')
    check(`locale/${label} detail is shipped by files`, covered, 'files=' + JSON.stringify(files))
  }
}

// 4. runtime declarations
check('engines.node present', typeof pkg.engines?.node === 'string', String(pkg.engines?.node))
check('engines.dsh present', typeof pkg.engines?.dsh === 'string', String(pkg.engines?.dsh))
// Prerelease ranges such as ^0.3.0-rc.4 contain letters (rc/alpha/beta),
// so allow ASCII letters in addition to the numeric/operator characters.
check('engines.dsh is a valid range', /^[<>=^~*\d\s.\-a-zA-Z]+$/.test(pkg.engines?.dsh || ''), String(pkg.engines?.dsh))
check('exports "." resolves to index.js', pkg.exports?.['.'] === './index.js', String(pkg.exports?.['.']))
check('exports "./client" resolves', pkg.exports?.['./client'] === './client.js', String(pkg.exports?.['./client']))
check('exports icon', typeof pkg.exports?.['./icon'] === 'string', String(pkg.exports?.['./icon']))

// 5. every file listed in `files` that is a concrete path must exist
for (const f of pkg.files || []) {
  if (f.includes('*')) continue
  check(`files entry exists: ${f}`, fs.existsSync(path.join(ROOT, 'packages', DIR, f)), '')
}

// 6. default config must not embed an absolute path either
const idx = fs.readFileSync(path.join(ROOT, 'packages', DIR, 'index.js'), 'utf8')
const cfgBlock = idx.slice(idx.indexOf('export const Config'), idx.indexOf('export const Config') + 900)
check('Config defaults carry no absolute path', !/[A-Za-z]:\\\\/.test(cfgBlock), '')

console.log(`\n==== release readiness (${DIR}): ${pass} passed, ${fail} failed ====`)
process.exit(fail > 0 ? 1 : 0)
