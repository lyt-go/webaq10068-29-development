// 端到端验收脚本：两个浏览器工作区（独立 context + 独立 localStorage）
// 演练「交回端导出旧 CSV + 来源签认 → 接收端导入 → 核实签认 → 两个原值复核
// → 汇集页续办 → 台账按来源查回 → 重复文件幂等 → 无签认折叠单元格禁止代办
// → 普通文本/相同单元格两种清单 → 纯文本不执行内容」。
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { spawn } = require('node:child_process')
function loadPlaywright() {
  try {
    return require('playwright')
  } catch {
    return require('/usr/local/lib/node_modules/playwright')
  }
}
const { chromium } = loadPlaywright()

const ROOT = path.resolve(__dirname, '..')
const FRONTEND = path.join(ROOT, 'frontend')
const RUN_DIR = path.join(ROOT, 'tmp-e2e', `run-${Date.now()}`)
const A_DIR = path.join(RUN_DIR, 'returner-A')
const B_DIR = path.join(RUN_DIR, 'receiver-B')
const FIX = path.join(RUN_DIR, 'fixtures')
for (const dir of [A_DIR, B_DIR, FIX]) fs.mkdirSync(dir, { recursive: true })

const CHROME = '/opt/s11-playwright-browsers/chromium-1194/chrome-linux/chrome'
const BASE = process.env.BASE_URL || 'http://127.0.0.1:4180'
const ENTRIES_KEY = 'script-guard-desk:entries'
const HANDOVER_KEY = 'script-guard-desk:sink-handover:v1'

const PLUS = '+备用'
const QUOTE_PLUS = "'+备用"
const COLLIDE_CELL = `"${QUOTE_PLUS}"` // 旧 CSV 中 +备用 与 '+备用 的共同单元格字节形态

const results = []
function check(name, condition, detail = '') {
  results.push({ name, ok: Boolean(condition), detail: String(detail) })
  console.log(`${condition ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`)
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
async function waitFor(fn, { timeout = 20000, interval = 150, label = '' } = {}) {
  const start = Date.now()
  let lastError
  while (Date.now() - start < timeout) {
    try {
      const value = await fn()
      if (value) return value
    } catch (error) {
      lastError = error
    }
    await sleep(interval)
  }
  throw new Error(`waitFor 超时: ${label || fn.name} ${lastError?.message || ''}`)
}

function sinkRow(id, marker, extra = {}) {
  return {
    id,
    status: extra.status || '已确认',
    pending: false,
    abnormal: false,
    '汇点路径': extra.path || `/sink/${extra.dir || 'handback'}/${String(id).padStart(4, '0')}`,
    '来源分支': extra.branch || '交回端一班',
    '流经标记': marker,
    '稿件标识': extra.doc || `DOC-${id}`,
    '经手编辑': extra.editor || '值班编辑',
    '登记日期': extra.date || '2026-12-08',
    '备注': extra.note || '',
  }
}

// 与前端 csvCell 完全一致的旧方言，用于造「无签认折叠清单」和安全样例。
function legacyCsvCell(value) {
  let text = value === null || value === undefined ? '' : String(value)
  if (/^[=+@-]/.test(text)) text = `'${text}`
  return `"${text.replace(/"/g, '""')}"`
}
function legacyCsv(rows) {
  const header = ['id', '汇点路径', '来源分支', '流经标记', '稿件标识', '经手编辑', '登记日期', '备注', 'status']
  const lines = [header.map(legacyCsvCell).join(',')]
  for (const row of rows) lines.push(header.map((field) => legacyCsvCell(row[field] ?? '')).join(','))
  return `﻿${lines.join('\n')}`
}

function startPreview() {
  return new Promise((resolve, reject) => {
    const child = spawn('node', ['node_modules/vite/bin/vite.js', 'preview', '--port', '4180', '--host', '127.0.0.1'], {
      cwd: FRONTEND,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let output = ''
    child.stdout.on('data', (chunk) => { output += chunk })
    child.stderr.on('data', (chunk) => { output += chunk })
    const deadline = Date.now() + 30000
    const timer = setInterval(async () => {
      try {
        const response = await fetch(`${BASE}/sink`, { signal: AbortSignal.timeout(1000) })
        if (response.ok) {
          clearInterval(timer)
          resolve(child)
        }
      } catch {
        if (Date.now() > deadline) {
          clearInterval(timer)
          reject(new Error(`preview 启动失败:\n${output}`))
        }
      }
    }, 500)
    child.on('exit', (code) => { clearInterval(timer); reject(new Error(`preview 退出 code=${code}\n${output}`)) })
  })
}

async function newWorkspace(browser, seedEntries) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true })
  if (seedEntries) {
    // Playwright 的 addInitScript 只向函数传一个 arg，这里把键和数据打包成单个对象。
    await context.addInitScript((payload) => {
      window.localStorage.setItem(payload.key, JSON.stringify(payload.data))
    }, { key: ENTRIES_KEY, data: seedEntries })
  }
  const page = await context.newPage()
  const dialogs = []
  page.on('dialog', async (dialog) => {
    dialogs.push(dialog.message())
    await dialog.dismiss().catch(() => {})
  })
  page.on('pageerror', (error) => console.log('PAGEERROR', error.message.slice(0, 400)))
  return { context, page, dialogs }
}

async function readHandoverDB(page) {
  return page.evaluate((key) => JSON.parse(window.localStorage.getItem(key) || '{}'), HANDOVER_KEY)
}
async function readSinkEntries(page) {
  return page.evaluate((key) => {
    const parsed = JSON.parse(window.localStorage.getItem(key) || '{}')
    return parsed.sink || null
  }, ENTRIES_KEY)
}

async function openCenter(page, testid) {
  await page.locator(`[data-testid="${testid}"]`).first().click()
  await page.locator('[data-testid="handover-modal"]').waitFor({ state: 'visible', timeout: 15000 })
}
async function closeCenter(page) {
  const modal = page.locator('[data-testid="handover-modal"]')
  if (await modal.count()) {
    await page.locator('[data-testid="handover-close"]').click()
    await waitFor(async () => (await page.locator('[data-testid="handover-modal"]').count()) === 0, { label: 'modal closed' })
  }
}
function itemRow(page, sourceFile, sourceRow) {
  return page.locator(
    `[data-testid="handover-section"] tr[data-source-file="${sourceFile}"][data-source-row="${sourceRow}"]`,
  )
}
function batchCompareCard(page, sourceRow) {
  return page.locator(`[data-testid="batch-view"] article.compare-card[data-source-row="${sourceRow}"]`)
}
async function waitNotice(page, pattern, timeout = 10000) {
  const start = Date.now()
  let last = ''
  while (Date.now() - start < timeout) {
    last = (await page.locator('[data-testid="handover-notice"]').textContent().catch(() => '')) || ''
    if (pattern.test(last)) return last
    await sleep(120)
  }
  throw new Error(`等待汇集通知匹配 ${pattern} 超时，最后文本：${last.slice(0, 200)}`)
}

async function main() {
  const preview = await startPreview()
  console.log(`preview ready at ${BASE}; run dir ${RUN_DIR}\n`)
  const browser = await chromium.launch({
    executablePath: CHROME,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-cache', '--disk-cache-size=1'],
  })

  try {
    // ---------- 0. 默认 120 条种子：三种原字面值在工作台可见 ----------
    {
      const ws = await newWorkspace(browser)
      const { page } = ws
      await page.goto(`${BASE}/sink`, { waitUntil: 'domcontentloaded' })
      await page.locator('[data-testid="open-create"]').waitFor({ state: 'visible' })
      await waitFor(async () => (await page.locator('[data-testid^="row-"]').count()) >= 120, { label: '120 rows' })
      const marker101 = await page.locator('[data-testid="row-101"] td').nth(2).textContent()
      const marker102 = await page.locator('[data-testid="row-102"] td').nth(2).textContent()
      check('120 条旧记录已播种', (await page.locator('[data-testid^="row-"]').count()) === 120)
      check('工作台保留加号备用原字面值 +备用（id101）', marker101 === PLUS, JSON.stringify(marker101))
      check('工作台保留带单引号原字面值 \'+备用（id102）', marker102 === QUOTE_PLUS, JSON.stringify(marker102))

      // 通过登记表单真实登记一个带单引号的标签，验证输入→存储→展示不被规范化
      await page.locator('[data-testid="open-create"]').click()
      await page.locator('[data-testid="create-汇点路径"]').fill('/sink/ui/quote')
      await page.locator('[data-testid="create-来源分支"]').fill('UI登记端')
      await page.locator('[data-testid="create-流经标记"]').fill(QUOTE_PLUS)
      await page.locator('[data-testid="submit-create"]').click()
      await waitFor(async () => (await page.locator('[data-testid="create-modal"]').count()) === 0, { label: 'create closed' })
      await waitFor(async () => (await page.locator('[data-testid="row-121"]').count()) === 1, { label: 'row 121' })
      const uiMarker = await page.locator('[data-testid="row-121"] td').nth(2).textContent()
      const stored = await readSinkEntries(page)
      const stored121 = stored.find((r) => r.id === 121)
      check('表单登记带单引号标签后表格原字面值正确', uiMarker === QUOTE_PLUS, JSON.stringify(uiMarker))
      check('localStorage 中登记值确为 \'+备用', stored121?.['流经标记'] === QUOTE_PLUS, JSON.stringify(stored121?.['流经标记']))
      await ws.context.close()
    }

    // ---------- 1. 交回端 A：两份同编号记录，走交回窗口导出 CSV + 签认 ----------
    const aEntries = {
      sink: [
        sinkRow(7, PLUS, { doc: 'A-PKG-007', note: '交回端原记录：加号开头备用标签', status: '已确认' }),
        sinkRow(8, '+备援-巡检', { doc: 'A-PKG-008', branch: '交回端一班', status: '待确认' }),
        sinkRow(9, '交回端普通记录', { doc: 'A-PKG-009', branch: '交回端二班', status: '草稿' }),
      ],
    }
    const wsA = await newWorkspace(browser, aEntries)
    const pageA = wsA.page
    const downloadsA = []
    pageA.on('download', (download) => downloadsA.push(download))
    await pageA.goto(`${BASE}/sink`, { waitUntil: 'domcontentloaded' })
    await pageA.locator('[data-testid="open-create"]').waitFor({ state: 'visible' })
    const aRow7 = await pageA.locator('[data-testid="row-7"] td').nth(2).textContent()
    check('交回端 A 工作台 id7 原值为 +备用', aRow7 === PLUS, JSON.stringify(aRow7))

    await openCenter(pageA, 'open-handback')
    await pageA.locator('[data-testid="handback-view"]').waitFor({ state: 'visible' })
    const countsText = await pageA.locator('[data-testid="handback-counts"]').textContent()
    check('交回窗口统计三种标签形态', /普通文本\s*1/.test(countsText) && /加号备用标签\s*2/.test(countsText), countsText.replace(/\s+/g, ' ').trim())

    await pageA.locator('[data-testid="handback-generate"]').click()
    await waitFor(() => downloadsA.length >= 2, { timeout: 20000, label: 'two downloads' })
    const savedA = {}
    for (const download of downloadsA) {
      const name = download.suggestedFilename()
      const target = path.join(A_DIR, name)
      await download.saveAs(target)
      savedA[name] = target
    }
    check('交回窗口下载实际 CSV（sink.csv）', Boolean(savedA['sink.csv']), Object.keys(savedA).join(','))
    check('交回窗口一同保存来源签认（sink.attest.json）', Boolean(savedA['sink.attest.json']), Object.keys(savedA).join(','))
    await pageA.locator('[data-testid="handback-done"]').waitFor({ state: 'visible', timeout: 5000 })

    const aCsv = fs.readFileSync(savedA['sink.csv'], 'utf8')
    const aAttest = JSON.parse(fs.readFileSync(savedA['sink.attest.json'], 'utf8'))
    const aCsvHash = crypto.createHash('sha256').update(fs.readFileSync(savedA['sink.csv'])).digest('hex')
    check('导出 CSV 带 UTF-8 BOM（旧清单方言）', aCsv.charCodeAt(0) === 0xfeff)
    check('id7 旧 CSV 单元格为共同形态 "\'+备用"', aCsv.includes(COLLIDE_CELL), JSON.stringify(COLLIDE_CELL))
    check('签认 SHA-256 与实际导出文件一致', aAttest.manifest.sha256 === aCsvHash, `${aAttest.manifest.sha256.slice(0, 12)} vs ${aCsvHash.slice(0, 12)}`)
    check('签认识别清单文件名与交回端 id7 原记录', aAttest.manifest.filename === 'sink.csv' && aAttest.records.find((r) => r.id === '7')?.marker === PLUS)
    check('CSV 文件本身不含工作区标识字段', !/workspace|workspaceId|browserContext/i.test(aCsv.split('\n')[1]))
    const attestIdA = aAttest.attestId

    // ---------- 2. 接收端 B：同编号 id7 原值本带单引号；先导出自己的文件证明同单元格 ----------
    const bEntries = {
      sink: [
        sinkRow(7, QUOTE_PLUS, { doc: 'B-WS-007', note: '接收区同号记录：加号前本来就有单引号', status: '待确认' }),
        sinkRow(11, '接收区自有普通标记', { doc: 'B-WS-011', branch: '接收端二班', status: '草稿' }),
      ],
    }
    const wsB = await newWorkspace(browser, bEntries)
    const pageB = wsB.page
    const downloadsB = []
    pageB.on('download', (download) => downloadsB.push(download))
    await pageB.goto(`${BASE}/sink`, { waitUntil: 'domcontentloaded' })
    await pageB.locator('[data-testid="open-create"]').waitFor({ state: 'visible' })
    const bRow7 = await pageB.locator('[data-testid="row-7"] td').nth(2).textContent()
    check('接收端 B 工作台 id7 原值为 \'+备用（带真实单引号）', bRow7 === QUOTE_PLUS, JSON.stringify(bRow7))

    await pageB.locator('[data-testid="export"]').click()
    await waitFor(() => downloadsB.length >= 1, { label: 'B csv download' })
    await downloadsB[0].saveAs(path.join(B_DIR, 'receiver-sink.csv'))
    const bCsv = fs.readFileSync(path.join(B_DIR, 'receiver-sink.csv'), 'utf8')
    check('两边文件同一编号 id7 的单元格文本相同', bCsv.includes(COLLIDE_CELL) && aCsv.includes(COLLIDE_CELL))
    const beforeEntriesB = await readSinkEntries(pageB)
    check('导入前接收区 id7 为 \'+备用、共 2 条', beforeEntriesB.find((r) => r.id === 7)['流经标记'] === QUOTE_PLUS && beforeEntriesB.length === 2)

    // ---------- 3. B 只提交一次选中的旧文件（+签认），不指定采用哪边 ----------
    await openCenter(pageB, 'open-import')
    await pageB.locator('[data-testid="import-csv"]').setInputFiles(A_DIR + '/sink.csv')
    await pageB.locator('[data-testid="import-attest"]').setInputFiles(A_DIR + '/sink.attest.json')
    await pageB.locator('[data-testid="import-submit"]').click()
    await pageB.locator('[data-testid="batch-view"]').waitFor({ state: 'visible', timeout: 15000 })
    const card7 = batchCompareCard(pageB, '7')
    await card7.waitFor({ state: 'visible' })
    const csvShown = await card7.locator('[data-testid^="compare-csv-"]').textContent()
    const sourceShown = await card7.locator('[data-testid^="compare-source-"]').textContent()
    const receiverShown = await card7.locator('[data-testid^="compare-receiver-"]').textContent()
    check('导入后清单单元格解析为折叠文本 \'+备用', csvShown === QUOTE_PLUS, JSON.stringify(csvShown))
    check('交回依据给出交回端真实原值 +备用', sourceShown === PLUS, JSON.stringify(sourceShown))
    check('接收区同编号原值显示为 \'+备用', receiverShown === QUOTE_PLUS, JSON.stringify(receiverShown))
    check('提交时已能查到交回签认（批次带 attestationId）', (await readHandoverDB(pageB)).batches[0]?.attestationId === attestIdA)
    check('此时还没有接收方复核（id7 review=none）', (await readHandoverDB(pageB)).items.find((i) => i.sourceRowId === '7')?.review === 'none')
    check('此时没有已确认移交', (await readHandoverDB(pageB)).receipts.length === 0)
    const afterImportEntries = await readSinkEntries(pageB)
    check('首次导入不改写接收区原有记录', JSON.stringify(afterImportEntries) === JSON.stringify(beforeEntriesB))

    // ---------- 4. 先从汇集页尝试续办：未复核必须被拦下 ----------
    await closeCenter(pageB)
    const row7Section = itemRow(pageB, 'sink.csv', '7')
    await row7Section.locator('button[data-testid^="continue-"]').click()
    const blockedNotice = await waitNotice(pageB, /复核/)
    check('未复核时汇集页续办被拒绝并引导复核', /复核/.test(blockedNotice), blockedNotice.trim().slice(0, 120))
    let dbB = await readHandoverDB(pageB)
    check('拦截后仍无接收记录、id7 仍 blocked', dbB.receipts.length === 0 && dbB.items.find((i) => i.sourceRowId === '7')?.transfer === 'blocked')

    // ---------- 5. 从原导入打开交回依据与两个原值，复核后开放 ----------
    await row7Section.locator('button[data-testid^="goto-batch-"]').click()
    await pageB.locator('[data-testid="batch-view"]').waitFor({ state: 'visible' })
    await pageB.locator('[data-testid="open-attestation"]').click()
    await pageB.locator('[data-testid="attestation-panel"]').waitFor({ state: 'visible' })
    const attIdShown = await pageB.locator('[data-testid="attest-id"]').textContent()
    const attJsonShown = await pageB.locator('[data-testid="attestation-json"]').textContent()
    check('交回依据面板识别该签认编号', attIdShown === attestIdA, attIdShown)
    check('交回依据 JSON 含清单校验和与 +备用 原记录', attJsonShown.includes(aAttest.manifest.sha256) && attJsonShown.includes(PLUS))
    await batchCompareCard(pageB, '7').locator('button[data-testid^="review-item-"]').click()
    await pageB.locator('[data-testid="batch-action-message"]').waitFor({ state: 'visible' })
    const reviewMsg = await pageB.locator('[data-testid="batch-action-message"]').textContent()
    check('逐笔复核成功并开放首次移交', /复核/.test(reviewMsg), reviewMsg.trim())
    dbB = await readHandoverDB(pageB)
    const item7AfterReview = dbB.items.find((i) => i.sourceRowId === '7' && i.sourceFile === 'sink.csv')
    check('复核后 id7 状态 ready', item7AfterReview.review === 'reviewed' && item7AfterReview.transfer === 'ready')
    await pageB.locator('[data-testid="back-to-sink"]').click()
    await waitFor(async () => (await pageB.locator('[data-testid="handover-modal"]').count()) === 0, { label: 'back to sink' })

    // ---------- 6. 再从原事项续办 → 一笔已确认移交 ----------
    await itemRow(pageB, 'sink.csv', '7').locator('button[data-testid^="continue-"]').click()
    const okNotice = await waitNotice(pageB, /接收记录[\s\S]*RCV-/)
    check('复核后续办成功并生成接收记录', /接收记录/.test(okNotice) && /RCV-/.test(okNotice), okNotice.trim().slice(0, 160))
    dbB = await readHandoverDB(pageB)
    check('恰好 1 笔接收记录且来源原值 +备用/接收原值 \'+备用', dbB.receipts.length === 1 &&
      dbB.receipts[0].sourceMarker === PLUS && dbB.receipts[0].receiverMarker === QUOTE_PLUS,
      JSON.stringify(dbB.receipts[0] ?? {}))
    const afterContinueEntries = await readSinkEntries(pageB)
    check('续办完成仍不改写接收区原有记录', JSON.stringify(afterContinueEntries) === JSON.stringify(beforeEntriesB))
    check('两个相同编号没有互相代办（接收区 id7 原值未被换成 +备用）', afterContinueEntries.find((r) => r.id === 7)['流经标记'] === QUOTE_PLUS)

    // ---------- 7. 重复交回同一文件：不生成第二笔批次/移交 ----------
    await openCenter(pageB, 'open-import')
    await pageB.locator('[data-testid="import-csv"]').setInputFiles(A_DIR + '/sink.csv')
    await pageB.locator('[data-testid="import-attest"]').setInputFiles(A_DIR + '/sink.attest.json')
    await pageB.locator('[data-testid="import-submit"]').click()
    await pageB.locator('[data-testid="batch-view"]').waitFor({ state: 'visible' })
    await sleep(600)
    dbB = await readHandoverDB(pageB)
    check('重复提交同一文件不新增批次（仍 1 个批次）', dbB.batches.length === 1, `batches=${dbB.batches.length}`)
    check('重复交回不生成第二笔已确认移交（仍 1 条回执）', dbB.receipts.length === 1, `receipts=${dbB.receipts.length}`)
    await closeCenter(pageB)

    // ---------- 8. 台账按来源查回 ----------
    await openCenter(pageB, 'open-ledger')
    await pageB.locator('[data-testid="ledger-source-filter"]').fill(attestIdA)
    await pageB.locator('[data-testid="ledger-search"]').click()
    await sleep(300)
    let receiptRows = pageB.locator('[data-testid^="receipt-row-"]')
    check('按签认编号可查回 A 方完成的接收', (await receiptRows.count()) === 1, `rows=${await receiptRows.count()}`)
    let ledgerText = await pageB.locator('[data-testid="ledger-view"]').textContent()
    check('查回记录含来源文件与两个原值', ledgerText.includes('sink.csv') && ledgerText.includes(PLUS) && ledgerText.includes(QUOTE_PLUS))
    await pageB.locator('[data-testid="ledger-source-filter"]').fill('+备用')
    await pageB.locator('[data-testid="ledger-search"]').click()
    await sleep(300)
    check('按来源原值 +备用 可查回', (await pageB.locator('[data-testid^="receipt-row-"]').count()) >= 1)
    await closeCenter(pageB)

    // ---------- 9. 普通文本清单（静态样例，无签认）→ 直接可续办 ----------
    await openCenter(pageB, 'open-import')
    await pageB.locator('[data-testid="import-csv"]').setInputFiles(path.join(ROOT, 'samples', 'plain.csv'))
    await pageB.locator('[data-testid="import-submit"]').click()
    await pageB.locator('[data-testid="batch-view"]').waitFor({ state: 'visible' })
    const plainCard201 = batchCompareCard(pageB, '201')
    await plainCard201.waitFor({ state: 'visible' })
    const plainCsvValue = await plainCard201.locator('[data-testid^="compare-csv-"]').textContent()
    check('普通文本清单导入后原值无折叠', plainCsvValue === '普通文本标签·北岭', JSON.stringify(plainCsvValue))
    check('普通文本件无需复核即可续办（无复核按钮）', (await plainCard201.locator('button[data-testid^="review-item-"]').count()) === 0)
    await closeCenter(pageB)
    for (const id of ['201', '202', '203']) {
      await itemRow(pageB, 'plain.csv', id).locator('button[data-testid^="continue-"]').click()
      await sleep(300)
    }
    dbB = await readHandoverDB(pageB)
    const plainReceipts = dbB.receipts.filter((r) => r.sourceFile === 'plain.csv')
    check('普通文本清单 3 笔全部续办完成', plainReceipts.length === 3, `plain receipts=${plainReceipts.length}`)
    await openCenter(pageB, 'open-ledger')
    await pageB.locator('[data-testid="ledger-source-filter"]').fill('plain.csv')
    await pageB.locator('[data-testid="ledger-search"]').click()
    await sleep(300)
    check('台账按来源 plain.csv 查回 3 条', (await pageB.locator('[data-testid^="receipt-row-"]').count()) === 3)
    await closeCenter(pageB)

    // ---------- 10. 相同单元格静态样例 + 签认 → 复核全部 → 续办 ----------
    await openCenter(pageB, 'open-import')
    await pageB.locator('[data-testid="import-csv"]').setInputFiles(path.join(ROOT, 'samples', 'collide.csv'))
    await pageB.locator('[data-testid="import-attest"]').setInputFiles(path.join(ROOT, 'samples', 'collide.attest.json'))
    await pageB.locator('[data-testid="import-submit"]').click()
    await pageB.locator('[data-testid="batch-view"]').waitFor({ state: 'visible' })
    const collideCard7 = batchCompareCard(pageB, '7')
    await collideCard7.waitFor({ state: 'visible' })
    check('静态相同单元格样例：CSV 单元格折叠为 \'+备用', (await collideCard7.locator('[data-testid^="compare-csv-"]').textContent()) === QUOTE_PLUS)
    check('静态样例签认真值为 +备用', (await collideCard7.locator('[data-testid^="compare-source-"]').textContent()) === PLUS)
    check('接收区同号原值仍为 \'+备用（B 工作区）', (await collideCard7.locator('[data-testid^="compare-receiver-"]').textContent()) === QUOTE_PLUS)
    await pageB.locator('[data-testid="review-all"]').click()
    await pageB.locator('[data-testid="batch-action-message"]').waitFor({ state: 'visible' })
    await closeCenter(pageB)
    for (const id of ['7', '8', '9']) {
      await itemRow(pageB, 'collide.csv', id).locator('button[data-testid^="continue-"]').click()
      await sleep(300)
    }
    dbB = await readHandoverDB(pageB)
    const collideReceipts = dbB.receipts.filter((r) => r.sourceFile === 'collide.csv')
    check('相同单元格清单 3 笔复核后续办完成', collideReceipts.length === 3, `collide receipts=${collideReceipts.length}`)
    check('相同单元格 id7 回执记录两个原值', collideReceipts.find((r) => r.sourceRowId === '7')?.sourceMarker === PLUS &&
      collideReceipts.find((r) => r.sourceRowId === '7')?.receiverMarker === QUOTE_PLUS)
    const finalEntriesB = await readSinkEntries(pageB)
    check('全部交接后接收区原始登记仍未被改写', JSON.stringify(finalEntriesB) === JSON.stringify(beforeEntriesB))

    // ---------- 11. 无签认的折叠单元格清单：禁止由同编号记录代办 ----------
    const ambiguousCsv = legacyCsv([
      sinkRow(7, PLUS, { doc: 'AMB-NOATT-7', note: '没有签认的折叠单元格', status: '草稿' }),
      sinkRow(404, '普通无签认', { doc: 'AMB-404', status: '草稿' }),
    ])
    const ambiguousPath = path.join(FIX, 'ambiguous-no-attest.csv')
    fs.writeFileSync(ambiguousPath, ambiguousCsv, 'utf8')
    await openCenter(pageB, 'open-import')
    await pageB.locator('[data-testid="import-csv"]').setInputFiles(ambiguousPath)
    await pageB.locator('[data-testid="import-submit"]').click()
    await pageB.locator('[data-testid="batch-view"]').waitFor({ state: 'visible' })
    await closeCenter(pageB)
    const ambRow = itemRow(pageB, 'ambiguous-no-attest.csv', '7')
    await ambRow.waitFor({ state: 'visible' })
    await ambRow.locator('button[data-testid^="continue-"]').click()
    const ambNotice = await waitNotice(pageB, /明确源记录|签认/)
    check('无签认折叠件续办被拒（不能互相代办）', /明确源记录|签认/.test(ambNotice), ambNotice.trim().slice(0, 140))
    dbB = await readHandoverDB(pageB)
    check('被拒后未新增回执', dbB.receipts.length === 7, `receipts=${dbB.receipts.length}（预期 1+3+3=7）`)

    // ---------- 12. 恶意内容只作纯文本：不执行、不生成元素/对话框 ----------
    const unsafeCsv = legacyCsv([
      sinkRow(301, '<img src=x onerror="window.__xss=1">', { doc: 'UNSAFE-301', status: '草稿' }),
    ])
    const unsafePath = path.join(FIX, 'unsafe-text.csv')
    fs.writeFileSync(unsafePath, unsafeCsv, 'utf8')
    await openCenter(pageB, 'open-import')
    await pageB.locator('[data-testid="import-csv"]').setInputFiles(unsafePath)
    await pageB.locator('[data-testid="import-submit"]').click()
    await pageB.locator('[data-testid="batch-view"]').waitFor({ state: 'visible' })
    const unsafeCard = batchCompareCard(pageB, '301')
    await unsafeCard.waitFor({ state: 'visible' })
    const unsafeText = await unsafeCard.locator('[data-testid^="compare-csv-"]').textContent()
    check('脚本 payload 作为纯文本原样展示', unsafeText.includes('<img src=x onerror='), JSON.stringify(unsafeText.slice(0, 60)))
    check('交接界面没有注入 img/script 元素', (await pageB.locator('[data-testid="handover-modal"] img, [data-testid="handover-modal"] script').count()) === 0)
    check('没有触发任何浏览器对话框', wsB.dialogs.length === 0, JSON.stringify(wsB.dialogs))
    await closeCenter(pageB)
    await wsA.context.close()
    await wsB.context.close()

    // ---------- 13. 台账总查回：四类来源都能查到 ----------
    const wsC = await newWorkspace(browser)
    const pageC = wsC.page
    await pageC.goto(`${BASE}/sink`, { waitUntil: 'domcontentloaded' })
    // B 的台账在 B 的 context；这里仅确认全新工作区台账为空态且页面正常。
    await pageC.locator('[data-testid="open-ledger"]').click()
    await pageC.locator('[data-testid="handover-modal"]').waitFor({ state: 'visible' })
    check('全新工作区台账为空态（localStorage 按工作区隔离）', (await pageC.locator('[data-testid="ledger-view"]').textContent()).includes('没有符合来源条件'))
    await wsC.context.close()
  } finally {
    await browser.close()
    preview.kill()
  }

  const failed = results.filter((r) => !r.ok)
  console.log(`\n===== 验收结果：${results.length - failed.length}/${results.length} 通过 =====`)
  fs.writeFileSync(path.join(RUN_DIR, 'report.json'), JSON.stringify({ runDir: RUN_DIR, results }, null, 2))
  if (failed.length) {
    console.log('失败项：')
    for (const item of failed) console.log(` - ${item.name} ${item.detail}`)
    process.exit(1)
  }
  console.log('全部端到端断言通过。')
}

main().catch((error) => {
  console.error('E2E 脚本异常:', error)
  process.exit(2)
})
