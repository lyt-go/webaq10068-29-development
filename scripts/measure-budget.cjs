// 首屏脚本体积测量：关闭缓存，gzip 生产预览，打开 /sink，
// 等到「登记污点汇集」按钮可用且导入窗口未打开时，汇总已收到的脚本字节。
function loadPlaywright() {
  try {
    return require('playwright')
  } catch {
    return require('/usr/local/lib/node_modules/playwright')
  }
}
const { chromium } = loadPlaywright()

const BASE = process.env.BASE_URL || 'http://127.0.0.1:4173'
const LIMIT = Number(process.env.LIMIT || 48000)

async function main() {
  const browser = await chromium.launch({
    executablePath: '/opt/s11-playwright-browsers/chromium-1194/chrome-linux/chrome',
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-cache', '--disk-cache-size=1', '--media-cache-size=1'],
  })
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await context.newPage()

  const cdp = await context.newCDPSession(page)
  await cdp.send('Network.enable')
  const meta = new Map()
  const cdpBytes = []
  cdp.on('Network.responseReceived', (event) => {
    meta.set(event.requestId, {
      url: event.response.url,
      type: event.type,
      encoding: event.response.headers['content-encoding'] || '',
      contentLength: event.response.headers['content-length'] || '',
    })
  })
  cdp.on('Network.loadingFinished', (event) => {
    const info = meta.get(event.requestId)
    if (!info) return
    const isScript = info.type === 'Script' || /\.js(\?|$)/.test(new URL(info.url).pathname)
    if (isScript) cdpBytes.push({ url: info.url, encodedDataLength: event.encodedDataLength, encoding: info.encoding })
  })

  const wireResponses = []
  page.on('response', (response) => {
    const url = response.url()
    if (/\.js(\?|$)/.test(new URL(url).pathname)) {
      wireResponses.push({ url, status: response.status(), encoding: response.headers()['content-encoding'] || '' })
    }
  })

  await page.goto(`${BASE}/sink`, { waitUntil: 'domcontentloaded' })
  const register = page.locator('[data-testid="open-create"]')
  await register.waitFor({ state: 'visible', timeout: 30000 })
  await register.waitFor({ state: 'attached', timeout: 5000 })
  const disabled = await register.isDisabled()
  const modalOpen = await page.locator('[data-testid="handover-modal"]').count()
  const rowCount = await page.locator('[data-testid^="row-"]').count()

  // 给资源计时一个稳定读数（不主动打开任何导入窗口）。
  await page.waitForTimeout(300)
  const timing = await page.evaluate(() =>
    performance
      .getEntriesByType('resource')
      .filter((entry) => entry.initiatorType === 'script' || /\.js(\?|$)/.test(entry.name))
      .map((entry) => ({
        name: entry.name.split('/').pop(),
        transferSize: entry.transferSize,
        encodedBodySize: entry.encodedBodySize,
        decodedBodySize: entry.decodedBodySize,
      })),
  )

  const cdpTotal = cdpBytes.reduce((sum, item) => sum + item.encodedDataLength, 0)
  const transferTotal = timing.reduce((sum, item) => sum + item.transferSize, 0)
  const encodedTotal = timing.reduce((sum, item) => sum + item.encodedBodySize, 0)
  const decodedTotal = timing.reduce((sum, item) => sum + item.decodedBodySize, 0)

  console.log('checkpoint: register visible, disabled =', disabled, '| import modals =', modalOpen, '| table rows =', rowCount)
  console.log('\nCDP loadingFinished encodedDataLength:')
  for (const item of cdpBytes) console.log(`  ${String(item.encodedDataLength).padStart(7)} ${item.encoding.padEnd(5)} ${item.url.split('/').pop()}`)
  console.log('  TOTAL cdpEncoded =', cdpTotal)
  console.log('\nResourceTiming:')
  for (const item of timing) {
    console.log(`  transfer=${String(item.transferSize).padStart(7)} encoded=${String(item.encodedBodySize).padStart(7)} decoded=${String(item.decodedBodySize).padStart(8)} ${item.name}`)
  }
  console.log('  TOTAL transferSize =', transferTotal, '| encodedBody =', encodedTotal, '| decoded =', decodedTotal)
  console.log(`\nBUDGET LIMIT = ${LIMIT}`)
  console.log('PASS(cdp)     =', cdpTotal <= LIMIT, `(${cdpTotal}/${LIMIT})`)
  console.log('PASS(transfer)=', transferTotal <= LIMIT, `(${transferTotal}/${LIMIT})`)
  console.log('PASS(encoded) =', encodedTotal <= LIMIT, `(${encodedTotal}/${LIMIT})`)
  const lazyLoaded = cdpBytes.some((item) => /HandoverCenter/.test(item.url))
  console.log('HandoverCenter chunk loaded before checkpoint =', lazyLoaded)

  await browser.close()
  const strict = Math.max(cdpTotal, transferTotal, encodedTotal)
  process.exit(strict <= LIMIT && !lazyLoaded && modalOpen === 0 && rowCount >= 120 ? 0 : 2)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
