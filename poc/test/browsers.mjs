// Does a sign-in survive a reload and a new tab? node test/browsers.mjs <function-url>  (after node build.mjs <url>)
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { chromium, firefox, webkit, devices } from '../../node_modules/@playwright/test/index.mjs'

const api = process.argv[2].replace(/\/$/, '')
const realDomain = !!process.env.APP_URL
const server = createServer((_, res) => { res.setHeader('Content-Type', 'text/html'); res.end(readFileSync('web/dist/index.html')) }).listen(5199)
const targets = [
  ['Chromium', chromium, {}],
  ['Chromium, third-party cookies blocked', chromium, { launch: { args: ['--test-third-party-cookie-phaseout'] } }],
  ['Firefox', firefox, {}],
  ['WebKit', webkit, {}],
  ['WebKit as iPhone', webkit, { context: devices['iPhone 15'] }],
]
const last = async (page) => {
  await page.locator('#log', { hasText: /Local record/ }).waitFor({ timeout: 30000 })
  return (await page.locator('#log').innerText()).match(/(SIGNED IN|SIGNED OUT|SERVER UNREACHABLE)/g)?.at(-1) ?? '?'
}
for (const [label, type, options] of targets) {
  let browser
  try { browser = await type.launch(options.launch) } catch (e) { console.log(`${label}: could not launch (${e.message.split('\n')[0]})`); continue }
  const sites = process.env.APP_URL ? [['real domain (sibling subdomains)', process.env.APP_URL]] : [['other site (localhost)', 'http://localhost:5199/'], ['same origin as function', `${api}/poc`]]
  for (const [site, url] of sites) {
    for (const mode of (process.env.MODES ?? 'managed,proxy,cookie,bearer').split(',')) {
      await new Promise((r) => setTimeout(r, 15000))
      const context = await browser.newContext(options.context)
      const page = await context.newPage()
      let result
      try {
        await page.goto(url); await last(page)
        await page.selectOption('#mode', mode)
        await page.locator('#log', { hasText: /Local record[\s\S]*Local record/ }).waitFor({ timeout: 30000 })
        await page.click('#register')
        await page.locator('#log', { hasText: /Register[\s\S]*Local record/ }).waitFor({ timeout: 30000 })
        const registered = (await page.locator('#log').innerText()).match(/Register: ([0-9]+)/)?.[1]
        const first = `(register ${registered}) ` + await last(page)
        await page.reload(); const reload = await last(page)
        const tab = await context.newPage(); await tab.goto(url); const second = await last(tab)
        await context.route(`${api}/v1/**`, (r) => r.abort()); await context.route('**/neondb/auth/**', (r) => r.abort())
        await tab.reload(); await last(tab)
        const offline = (await tab.locator('#log').innerText()).includes('Local record: saved')
        result = `sign-in ${first}; reload ${reload}; new tab ${second}; local record with Neon blocked ${offline ? 'kept' : 'LOST'}`
      } catch (e) { result = 'ERROR ' + e.message.split('\n')[0] + ' | ' + (await page.locator('#log').innerText().catch(() => '')).split('\n').slice(2).join(' / ') }
      console.log(`${label} | ${site} | ${mode} | ${result}`)
      await context.close()
    }
  }
  await browser.close()
}
server.close()
