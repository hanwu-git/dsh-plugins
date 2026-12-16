/**
 * Verify the Qoder CN/Global split in unified-model-center client.js.
 *
 * Checks, against source, that:
 *  1. two distinct Qoder channel entries exist with the exact ids used by
 *     credit-hud (qoder / qoderGlobal);
 *  2. each channel carries its own region-scoped usage + refresh route;
 *  3. providerId matches the two DSH providers the Qoder connector registers;
 *  4. both channels share one model parser, and that parser maps Qoder's
 *     usage/refresh fields the way the picker expects.
 *
 * Run: node scripts/verify-qoder-regions.mjs
 */
import { readFileSync } from 'node:fs'

const src = readFileSync(new URL('../client.js', import.meta.url), 'utf8')

let failures = 0
const check = (name, cond, detail = '') => {
  if (!cond) failures++
  console.log(`[${cond ? 'PASS' : 'FAIL'}] ${name}${detail === '' ? '' : ` — ${detail}`}`)
}

// ---- 1. parseQoderModels maps the Qoder model shape -----------------------
const parseMatch = src.match(/const parseQoderModels = j => (\(j\.models \|\| \[\]\)\.map\(m => \(\{[\s\S]*?\}\)\))/)
check('parseQoderModels defined', !!parseMatch)
if (parseMatch) {
  const parse = (0, eval)(`(j => ${parseMatch[1]})`)
  const models = parse({
    models: [
      { key: 'k1', name: 'Model 1', creditMultiplier: 1.5, contextWindow: 128000, supportsImages: true, supportsThinking: true, thinkingEfforts: ['low', 'high'] },
      { id: 'k2', name: 'Free', creditMultiplier: 0, contextWindow: 32000, supportsImages: false, supportsThinking: false },
    ],
  })
  check('parse maps one row per model', models.length === 2, String(models.length))
  check('parse uses key (or id) and name', models[0].id === 'k1' && models[1].id === 'k2' && models[0].name === 'Model 1')
  check('parse formats rate as xNN.NN', models[0].rate === 'x1.50' && models[1].rate === 'x0.00', `${models[0].rate} / ${models[1].rate}`)
  check('parse maps ctx / image / effort', models[0].ctx === 128000 && models[0].image === true && models[0].effort.length === 2)
  check('parse null effort when no thinking', models[1].effort === null)
}

// ---- 2. two channels, distinct ids, region-scoped routes -----------------
const qoderBlock = src.match(/const parseQoderModels[\s\S]*?\n    const PROVIDERS = \[([\s\S]*?)\n    \]/)
check('PROVIDERS block extracted', !!qoderBlock)
if (qoderBlock) {
  const body = qoderBlock[1]
  check('has qoder (CN) channel', /id: 'qoder',/.test(body))
  check('has qoderGlobal channel', /id: 'qoderGlobal',/.test(body))
  check('CN channel label is Qoder 国内', /id: 'qoder', label: 'Qoder 国内'/.test(body))
  check('Global channel label is Qoder 国际', /id: 'qoderGlobal', label: 'Qoder 国际'/.test(body))
  check('CN providerId is qoder', /id: 'qoder', label: 'Qoder 国内', providerId: 'qoder'/.test(body))
  check('Global providerId is qoder-global', /id: 'qoderGlobal', label: 'Qoder 国际', providerId: 'qoder-global'/.test(body))
  check('CN usage route is region=cn', /path: '\/plugins\/dsh-connect-qoder\/usage\?region=cn'/.test(body))
  check('Global usage route is region=global', /path: '\/plugins\/dsh-connect-qoder\/usage\?region=global'/.test(body))
  check('CN refresh route is region=cn', /refreshPath: '\/plugins\/dsh-connect-qoder\/models\/refresh\?region=cn'/.test(body))
  check('Global refresh route is region=global', /refreshPath: '\/plugins\/dsh-connect-qoder\/models\/refresh\?region=global'/.test(body))
  const parseUses = (body.match(/parse: parseQoderModels/g) || []).length
  check('both channels share parseQoderModels', parseUses === 2, `${parseUses} uses`)
  check('no bare qoder usage route left', !/\/plugins\/dsh-connect-qoder\/usage'/.test(body))
}

console.log(`\n${failures === 0 ? 'ALL PASS' : `${failures} FAILURE(S)`}`)
process.exit(failures === 0 ? 0 : 1)
