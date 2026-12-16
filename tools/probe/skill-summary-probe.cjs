/**
 * Probe: how many real skills would need a Chinese summary.
 *
 * Mirrors the two predicates the plugin uses (frontmatter description parsing
 * and the CJK ratio test) against the real skill roots on this machine, so the
 * summarizer's workload can be checked without a running DSH.
 */
const { readFileSync, readdirSync, existsSync } = require('node:fs')
const { join } = require('node:path')

function readDesc(skillPath) {
  let raw
  try {
    raw = readFileSync(skillPath, 'utf8')
  } catch {
    return ''
  }
  const m = /^---\s*\r?\n([\s\S]*?)\r?\n---/.exec(raw)
  if (!m) return ''
  const body = m[1]
  const folded = /^description:\s*[>|]-?\s*\r?\n((?:[ \t]+.*\r?\n?)+)/m.exec(body)
  if (folded) {
    return folded[1].split(/\r?\n/).map(l => l.trim()).filter(Boolean).join(' ').trim()
  }
  const plain = /^description:\s*(.+)$/m.exec(body)
  return plain ? plain[1].trim().replace(/^['"]|['"]$/g, '') : ''
}

function isMostlyChinese(text) {
  const v = String(text || '')
  if (v.trim() === '') return false
  const cjk = (v.match(/[\u4e00-\u9fff]/g) || []).length
  const letters = (v.match(/[A-Za-z\u4e00-\u9fff]/g) || []).length
  if (letters === 0) return false
  return cjk / letters >= 0.3
}

const roots = [
  join(process.env.USERPROFILE, '.agents', 'skills'),
  join(process.env.USERPROFILE, '.dsh', 'skills'),
]

let need = 0
let zh = 0
let empty = 0
for (const root of roots) {
  if (!existsSync(root)) continue
  console.log(`--- ${root} ---`)
  for (const name of readdirSync(root)) {
    const p = join(root, name, 'SKILL.md')
    if (!existsSync(p)) continue
    const d = readDesc(p)
    if (!d) {
      empty += 1
      console.log(`EMPTY ${name}`)
      continue
    }
    const chinese = isMostlyChinese(d)
    if (chinese) zh += 1
    else need += 1
    const tag = chinese ? 'ZH  ' : 'EN  '
    console.log(`${tag} ${name.padEnd(30)} ${d.slice(0, 60)}`)
  }
}
console.log('')
console.log(`需要中文概括 = ${need}   已是中文 = ${zh}   无描述 = ${empty}`)
