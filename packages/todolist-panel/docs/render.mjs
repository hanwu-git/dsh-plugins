import { createRequire } from 'node:module'
import path from 'node:path'
import fs from 'node:fs'

const profile = path.join(process.env.USERPROFILE, '.dsh', 'profiles', 'desktop')
const require = createRequire(path.join(profile, 'package.json'))
const { chromium } = require('playwright')

const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1'))
const html = path.join(here, 'mockup.html')
const out = path.join(here, 'shots')
fs.mkdirSync(out, { recursive: true })

const browser = await chromium.launch({
  executablePath: path.join(process.env.USERPROFILE, 'AppData', 'Local', 'ms-playwright', 'chromium-1243', 'chrome-win64', 'chrome.exe'),
})
const page = await browser.newPage({ viewport: { width: 1280, height: 1000 }, deviceScaleFactor: 2 })
await page.goto('file:///' + html.replace(/\\/g, '/'))
await page.waitForTimeout(300)

for (const id of ['s1', 's2', 's3', 's4', 's5', 's6', 's7']) {
  const el = await page.$('#' + id)
  await el.screenshot({ path: path.join(out, `${id}.png`) })
}
await page.screenshot({ path: path.join(out, 'overview.png'), fullPage: true })
await browser.close()
console.log('ok')

