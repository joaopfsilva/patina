// Capture README screenshots from the running dev server.
//   pnpm exec playwright install chromium   # one-time, downloads the browser
//   pnpm dev                                # terminal 1 (serves :5173)
//   pnpm screenshots                        # terminal 2
// Override the URL with URL=http://localhost:4173 (e.g. against `pnpm preview`).

import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'

const URL = process.env.URL || 'http://localhost:5173'
mkdirSync('docs', { recursive: true })

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })

await page.goto(URL, { waitUntil: 'networkidle' })
await page.waitForSelector('.strip-item', { timeout: 20000 }) // sample photos loaded
await page.waitForTimeout(1500) // thumbnails + first WebGL render settle

// 1) Library
await page.screenshot({ path: 'docs/library.png' })
console.log('wrote docs/library.png')

// 2) Develop — a colorful sample, with a preset applied for pop
await page.locator('.grid-cell').nth(1).click()
await page.locator('.module-btn', { hasText: 'Develop' }).click()
await page.waitForSelector('.canvas-stage canvas')
await page.waitForTimeout(800)
await page
  .locator('.preset-item', { hasText: 'Golden Hour' })
  .first()
  .click()
  .catch(() => {})
await page.waitForTimeout(1200)
await page.screenshot({ path: 'docs/develop.png' })
console.log('wrote docs/develop.png')

// 3) Masking — add a radial mask so the on-canvas overlay shows
try {
  await page.locator('.panel-header', { hasText: 'Masking' }).first().click()
  await page.waitForTimeout(300)
  await page.locator('.mask-add', { hasText: 'Radial' }).first().click()
  await page.waitForTimeout(1000)
  await page.screenshot({ path: 'docs/masking.png' })
  console.log('wrote docs/masking.png')
} catch (e) {
  console.warn('masking shot skipped:', e.message)
}

await browser.close()
