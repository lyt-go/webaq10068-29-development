<template>
  <div class="modal-backdrop handover-backdrop" data-testid="handover-modal" @click.self="close">
    <div class="modal handover-modal" role="dialog" aria-modal="true" aria-label="旧清单导入、交回签认与接收台账">
      <header class="handover-modal-head">
        <h3>污点汇集 · 旧清单交接</h3>
        <button class="btn ghost" type="button" data-testid="handover-close" @click="close">关闭</button>
      </header>

      <nav class="handover-tabs" aria-label="交接功能">
        <button type="button" :class="{ active: view === 'import' }" data-testid="tab-import" @click="switchView('import')">
          旧清单导入
        </button>
        <button type="button" :class="{ active: view === 'records' }" data-testid="tab-records" @click="switchView('records')">
          原导入记录（{{ batches.length }}）
        </button>
        <button type="button" :class="{ active: view === 'ledger' }" data-testid="tab-ledger" @click="switchView('ledger')">
          接收台账·按来源查回（{{ receipts.length }}）
        </button>
        <button type="button" :class="{ active: view === 'handback' }" data-testid="tab-handback" @click="switchView('handback')">
          交回签认窗口
        </button>
      </nav>

      <div class="handover-body">
        <!-- ============ 导入 ============ -->
        <section v-if="view === 'import'" data-testid="import-view">
          <p class="handover-hint">
            选择交回方实际导出的旧 CSV（按纯文本解析，<strong>不执行任何单元格内容</strong>）。
            若与清单一同保存了来源签认 JSON，请一并选择；签认会按 SHA-256 核实清单并给出交回端真实原值。
            导入只提交一次选中的旧文件，不需要指定采用哪一边的值。
          </p>

          <div class="file-pick">
            <label class="file-label">
              <span>旧清单 CSV（必选，只提交这一个文件）</span>
              <input ref="csvInput" type="file" accept=".csv,text/csv" data-testid="import-csv" @change="onCsvChange" />
            </label>
            <label class="file-label">
              <span>来源签认 JSON（与 CSV 一同保存，可选）</span>
              <input ref="attestInput" type="file" accept=".json,application/json" data-testid="import-attest" @change="onAttestChange" />
            </label>
          </div>
          <p class="selected-file" data-testid="selected-files">
            已选清单：{{ csvFile ? csvFile.name : '未选择' }}；签认：{{ attestation ? attestation.attestId : (attestFile?.name ?? '未选择') }}
          </p>

          <div class="sample-row">
            <span class="muted-text">本机静态样例：</span>
            <button class="link" type="button" data-testid="load-sample-plain" @click="loadSample('plain')">载入普通文本清单</button>
            <span>·</span>
            <button class="link" type="button" data-testid="load-sample-collide" @click="loadSample('collide')">载入相同单元格清单（含签认）</button>
          </div>

          <details v-if="csvPreview" class="raw-preview-wrap">
            <summary>查看文件原文（纯文本，不执行）</summary>
            <pre class="raw-preview" data-testid="csv-raw-preview">{{ csvPreview }}</pre>
          </details>

          <p v-if="importError" class="notice-err handover-notice" role="alert" data-testid="import-error">{{ importError }}</p>
          <p v-if="importMessage" class="notice-ok handover-notice" role="status" data-testid="import-message">{{ importMessage }}</p>

          <div class="page-actions handover-submit-row">
            <button class="btn primary" type="button" data-testid="import-submit" :disabled="!csvFile || busy" @click="submitImport">
              {{ busy ? '核实并导入中…' : '提交选中的旧清单（仅一次）' }}
            </button>
            <button v-if="batches.length" class="btn" type="button" data-testid="goto-records" @click="switchView('records')">
              查看原导入记录
            </button>
          </div>
        </section>

        <!-- ============ 原导入记录列表 ============ -->
        <section v-else-if="view === 'records'" data-testid="records-view">
          <div v-if="!batches.length" class="handover-empty">还没有导入记录。</div>
          <ul v-else class="batch-list">
            <li v-for="batch in batches" :key="batch.batchId" class="batch-card" :data-testid="`batch-card-${batch.batchId}`">
              <div class="batch-main">
                <strong>{{ batch.fileName }}</strong>
                <span class="muted-text mono">{{ batch.batchId }} · {{ batch.rowCount }} 个编号 · {{ formatTime(batch.importedAt) }}</span>
                <span class="badge" :class="batchStatusClass(batch.status)">{{ batch.status }}</span>
                <span class="badge" :class="batch.attestationMatched ? 'done' : 'muted'">
                  {{ batch.attestationMatched ? '签认已核实' : '无签认' }}
                </span>
              </div>
              <button class="btn" type="button" :data-testid="`open-batch-${batch.batchId}`" @click="openBatch(batch.batchId)">
                打开原导入
              </button>
            </li>
          </ul>
        </section>

        <!-- ============ 批次详情：交回依据 + 两个原值 + 复核 ============ -->
        <section v-else-if="view === 'batch' && currentBatch" data-testid="batch-view">
          <div class="batch-detail-head">
            <button class="link" type="button" data-testid="batch-back-records" @click="switchView('records')">← 返回原导入记录</button>
            <h4 data-testid="batch-title">{{ currentBatch.fileName }}</h4>
            <p class="muted-text mono">
              {{ currentBatch.batchId }} · 导入于 {{ formatTime(currentBatch.importedAt) }} ·
              SHA-256 <code>{{ currentBatch.fileHash }}</code>
            </p>
            <p class="handover-hint">
              导入不会采用任何一边的值，也不改写接收区记录。请打开交回依据，对照<strong>交回端真实原值</strong>与
              <strong>接收区同编号原值</strong>；确认后逐笔复核，再回汇集页从原事项续办。
            </p>
          </div>

          <div class="page-actions">
            <button class="btn" type="button" data-testid="open-attestation" @click="showAttestation = !showAttestation">
              {{ showAttestation ? '收起交回依据' : '打开交回依据（来源签认）' }}
            </button>
            <button
              v-if="pendingReviewItems.length"
              class="btn primary"
              type="button"
              data-testid="review-all"
              @click="reviewAll"
            >
              全部复核两个原值并开放（{{ pendingReviewItems.length }}）
            </button>
            <button class="btn" type="button" data-testid="back-to-sink" @click="close">返回汇集页续办</button>
          </div>

          <div v-if="actionMessage" class="handover-notice" :class="actionOk ? 'notice-ok' : 'notice-err'" role="status" data-testid="batch-action-message">
            {{ actionMessage }}
          </div>

          <div v-if="showAttestation" class="attestation-wrap" data-testid="attestation-panel">
            <template v-if="currentAttestation">
              <p class="attestation-summary">
                签认编号 <code data-testid="attest-id">{{ currentAttestation.attestId }}</code>；
                交回端 <strong>{{ currentAttestation.sourceLabel }}</strong>；
                生成于 {{ formatTime(currentAttestation.createdAt) }}；
                识别清单 <code>{{ currentAttestation.manifest.filename || currentBatch.fileName }}</code>，
                覆盖 {{ currentAttestation.records.length }} 条交回端原记录。
              </p>
              <pre class="attest-json" data-testid="attestation-json">{{ attestationJson }}</pre>
            </template>
            <p v-else class="notice-err">该批次没有匹配到来源签认文件或本机签认库记录。</p>
          </div>

          <div class="compare-list">
            <article
              v-for="item in batchItems"
              :key="item.uid"
              class="compare-card"
              :data-testid="`compare-${item.uid}`"
              :data-source-row="item.sourceRowId"
            >
              <header class="compare-head">
                <strong>同编号 #{{ item.sourceRowId }}</strong>
                <span class="badge" :class="shapeBadgeClass(item.markerShape)">{{ shapeLabel(item) }}</span>
                <span class="badge" :class="evidenceBadgeClass(item)">{{ evidenceLabel(item) }}</span>
              </header>
              <div class="compare-grid">
                <div class="compare-cell">
                  <span>清单单元格（旧 CSV 解析后的可见文本）</span>
                  <code class="literal" :data-testid="`compare-csv-${item.uid}`">{{ item.csvMarker || '—' }}</code>
                </div>
                <div class="compare-cell">
                  <span>交回端工作台真实原值（来源签认）</span>
                  <code v-if="item.sourceMarker !== null" class="literal literal-source" :data-testid="`compare-source-${item.uid}`">{{ item.sourceMarker || '（空）' }}</code>
                  <span v-else class="muted-text" data-testid="compare-source-missing">签认未覆盖该编号</span>
                </div>
                <div class="compare-cell">
                  <span>接收方工作台同编号原值（未被改写）</span>
                  <code v-if="item.receiverMarker !== null" class="literal" :data-testid="`compare-receiver-${item.uid}`">{{ item.receiverMarker || '（空）' }}</code>
                  <span v-else class="muted-text" data-testid="compare-receiver-missing">接收区当前无同编号记录</span>
                </div>
              </div>
              <footer class="compare-foot">
                <span class="badge" :class="transferBadgeClass(item)">{{ transferLabel(item) }}</span>
                <button
                  v-if="item.evidence === 'attestation' && item.review === 'none'"
                  class="btn primary small"
                  type="button"
                  :data-testid="`review-item-${item.uid}`"
                  :data-source-row="item.sourceRowId"
                  @click="reviewOne(item)"
                >
                  我已看到两个原值，复核并开放该笔
                </button>
                <span v-else-if="item.review === 'reviewed' && item.transfer !== 'confirmed'" class="notice-ok">
                  接收方已复核，已开放首次移交——返回汇集页点「续办」
                </span>
                <span v-else-if="item.transfer === 'confirmed'" class="notice-ok">
                  已确认移交（{{ item.receiptId }}）
                </span>
                <span v-else-if="item.evidence === 'none'" class="notice-err">
                  无明确源记录，不能续办；请补签认后重新导入同一清单不会重复建批
                </span>
              </footer>
            </article>
          </div>
        </section>

        <!-- ============ 接收台账 / 按来源查回 ============ -->
        <section v-else-if="view === 'ledger'" data-testid="ledger-view">
          <div class="ledger-filter-bar">
            <label>
              <span>按来源查回（来源文件 / 签认编号 / 批次 / 源原值 / 编号）</span>
              <input v-model="sourceQuery" type="search" data-testid="ledger-source-filter" placeholder="例如 sink.csv、ATT-、+备用" @keyup.enter="refresh" />
            </label>
            <button class="btn" type="button" data-testid="ledger-search" @click="refresh">查询</button>
            <button class="btn ghost" type="button" data-testid="ledger-clear" @click="sourceQuery = ''; refresh()">清除</button>
          </div>
          <div v-if="!filteredReceipts.length" class="handover-empty">
            没有符合来源条件的已完成接收。完成复核与续办后，接收记录会出现在这里。
          </div>
          <div v-else class="table-scroll">
            <table class="data-table">
              <thead>
                <tr>
                  <th>接收记录</th>
                  <th>来源文件</th>
                  <th>来源签认</th>
                  <th>编号</th>
                  <th>来源原值</th>
                  <th>接收区原值</th>
                  <th>完成时间</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="receipt in filteredReceipts" :key="receipt.receiptId" :data-testid="`receipt-row-${receipt.receiptId}`">
                  <td class="mono">{{ receipt.receiptId }}</td>
                  <td>{{ receipt.sourceFile }}</td>
                  <td class="mono">{{ receipt.attestationId ?? '—' }}</td>
                  <td class="mono">#{{ receipt.sourceRowId }}</td>
                  <td><code class="literal">{{ receipt.sourceMarker }}</code></td>
                  <td><code v-if="receipt.receiverMarker !== undefined" class="literal">{{ receipt.receiverMarker }}</code><span v-else>—</span></td>
                  <td>{{ formatTime(receipt.confirmedAt) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <!-- ============ 交回签认窗口 ============ -->
        <section v-else-if="view === 'handback'" data-testid="handback-view">
          <p class="handover-hint">
            交回窗口把当前工作台的真实登记导出为既有旧 CSV（值班仍可读），并<strong>事先写好一份来源签认</strong>，
            与实际导出的 CSV 一同保存到同一目录。签认按文件 SHA-256 识别这份清单，并逐条记录交回端原字面值；
            CSV 文件本身不含工作区标识。
          </p>
          <div class="handback-controls">
            <label class="file-label">
              <span>按关键字缩小交回范围（留空 = 全部 {{ sinkRows.length }} 条当前记录）</span>
              <input v-model="handbackFilter" type="search" data-testid="handback-filter" placeholder="例如 +备用、SINK-OLD、编号 7" />
            </label>
            <p class="handback-counts" data-testid="handback-counts">
              本次将导出 <strong>{{ handbackRows.length }}</strong> 条；其中普通文本
              <strong>{{ kindCounts.plain }}</strong>、加号备用标签
              <strong>{{ kindCounts.plus }}</strong>、带单引号标签
              <strong>{{ kindCounts.quote }}</strong>。
            </p>
          </div>
          <p v-if="handbackError" class="notice-err handover-notice" role="alert" data-testid="handback-error">{{ handbackError }}</p>
          <p v-if="handbackDone" class="notice-ok handover-notice" role="status" data-testid="handback-done">{{ handbackDone }}</p>
          <div class="page-actions">
            <button class="btn primary" type="button" data-testid="handback-generate" :disabled="busy" @click="generateHandbackPackage">
              {{ busy ? '正在写签认与导出…' : '导出实际 CSV 并写来源签认（两个文件一同保存）' }}
            </button>
            <button class="btn" type="button" data-testid="handback-csv-only" @click="exportCsvOnly">仅导出旧 CSV（供值班阅读）</button>
          </div>
        </section>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'

import { downloadEntries, downloadTextFile, entriesCsv } from '@/api/local-service'
import { listRows } from '@/data/local-store'
import { centerUi, closeCenter } from '@/sink/center-ui'
import { csvToRecords } from '@/sink/csv'
import {
  buildAttestation,
  classifyLiteral,
  getAttestation,
  importOldManifest,
  listBatches,
  listItems,
  listReceipts,
  normalizeAttestation,
  rememberAttestation,
  reviewBatch,
  reviewItem,
  subscribeHandover,
  attestationSidecarName,
  type HandoverItem,
  type ImportBatch,
  type Receipt,
  type SourceAttestation,
} from '@/sink/handover-store'

type View = 'import' | 'records' | 'batch' | 'ledger' | 'handback'

const view = ref<View>(centerUi.view)
const batches = ref<ImportBatch[]>([])
const allItems = ref<HandoverItem[]>([])
const receipts = ref<Receipt[]>([])

const csvInput = ref<HTMLInputElement | null>(null)
const attestInput = ref<HTMLInputElement | null>(null)
const csvFile = ref<File | null>(null)
const attestFile = ref<File | null>(null)
const attestation = ref<SourceAttestation | null>(null)
const csvPreview = ref('')
const busy = ref(false)
const importError = ref('')
const importMessage = ref('')
const actionMessage = ref('')
const actionOk = ref(true)
const showAttestation = ref(false)
const sourceQuery = ref('')
const handbackFilter = ref('')
const handbackError = ref('')
const handbackDone = ref('')
const sinkRows = ref(listRows('sink'))
let unsubscribe: (() => void) | null = null

const currentBatch = computed<ImportBatch | null>(() => batches.value.find((batch) => batch.batchId === centerUi.batchId) ?? null)
const batchItems = computed<HandoverItem[]>(() => allItems.value.filter((item) => item.batchId === centerUi.batchId))
const pendingReviewItems = computed(() => batchItems.value.filter((item) => item.evidence === 'attestation' && item.review === 'none'))
const currentAttestation = computed<SourceAttestation | null>(() => getAttestation(currentBatch.value?.attestationId))
const attestationJson = computed(() => (currentAttestation.value ? JSON.stringify(currentAttestation.value, null, 2) : ''))
const filteredReceipts = computed<Receipt[]>(() => listReceipts(sourceQuery.value))

const handbackRows = computed(() => {
  const keyword = handbackFilter.value.trim().toLowerCase()
  if (!keyword) return sinkRows.value
  return sinkRows.value.filter((row) =>
    Object.values(row)
      .join('\n')
      .toLowerCase()
      .includes(keyword),
  )
})
const kindCounts = computed(() => {
  const counts = { plain: 0, plus: 0, quote: 0 }
  for (const row of handbackRows.value) {
    const shape = classifyLiteral(String(row['流经标记'] ?? ''))
    if (shape === 'plus') counts.plus += 1
    else if (shape === 'quote-trigger') counts.quote += 1
    else counts.plain += 1
  }
  return counts
})

function refresh() {
  batches.value = listBatches()
  allItems.value = listItems()
  receipts.value = listReceipts('')
  sinkRows.value = listRows('sink')
}

function close() {
  closeCenter()
}

function switchView(next: View) {
  view.value = next
  centerUi.view = next
  actionMessage.value = ''
  if (next === 'ledger') refresh()
}

function openBatch(batchId: string) {
  centerUi.batchId = batchId
  view.value = 'batch'
  centerUi.view = 'batch'
  showAttestation.value = false
  actionMessage.value = ''
  refresh()
}

function formatTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

function batchStatusClass(status: ImportBatch['status']): string {
  if (status === '已完成') return 'done'
  if (status === '可续办') return 'ready'
  if (status === '待复核') return 'blocked'
  return 'muted'
}

function evidenceLabel(item: HandoverItem): string {
  if (item.evidence === 'attestation') return '已核实来源签认'
  if (item.evidence === 'csv-plain') return '清单原文即源记录'
  return '缺少明确源记录'
}
function evidenceBadgeClass(item: HandoverItem): string {
  if (item.evidence === 'attestation') return 'done'
  if (item.evidence === 'csv-plain') return 'ready'
  return 'blocked'
}
function transferLabel(item: HandoverItem): string {
  if (item.transfer === 'confirmed') return '已确认移交'
  if (item.transfer === 'ready') return item.evidence === 'attestation' ? '已复核·可续办' : '可续办'
  return item.evidence === 'attestation' ? '待接收方复核' : '禁止代办'
}
function transferBadgeClass(item: HandoverItem): string {
  if (item.transfer === 'confirmed') return 'done'
  if (item.transfer === 'ready') return 'ready'
  return 'blocked'
}
function shapeLabel(item: HandoverItem): string {
  switch (item.markerShape) {
    case 'plus':
      return '加号开头备用标签'
    case 'quote-trigger':
      return '带单引号标签'
    case 'collapsed':
      return '旧CSV相同单元格'
    default:
      return '普通文本'
  }
}
function shapeBadgeClass(shape: HandoverItem['markerShape']): string {
  if (shape === 'plain') return 'muted'
  if (shape === 'plus') return 'ready'
  if (shape === 'quote-trigger') return 'blocked'
  return 'blocked'
}

function onCsvChange(event: Event) {
  const input = event.target as HTMLInputElement
  csvFile.value = input.files?.[0] ?? null
  csvPreview.value = ''
  importError.value = ''
  importMessage.value = ''
  if (csvFile.value) {
    void csvFile.value.text().then((text) => {
      csvPreview.value = text.slice(0, 1200)
    })
  }
}

async function onAttestChange(event: Event) {
  const input = event.target as HTMLInputElement
  attestFile.value = input.files?.[0] ?? null
  attestation.value = null
  importError.value = ''
  if (!attestFile.value) return
  try {
    const parsed = JSON.parse(await attestFile.value.text()) as unknown
    const normalized = normalizeAttestation(parsed)
    if (!normalized) throw new Error('unrecognized')
    attestation.value = normalized
  } catch {
    importError.value = '来源签认文件无法识别：需要包含清单 SHA-256 与逐条来源记录的 JSON。'
    attestFile.value = null
    if (attestInput.value) attestInput.value.value = ''
  }
}

async function loadSample(kind: 'plain' | 'collide') {
  importError.value = ''
  importMessage.value = ''
  try {
    const base = import.meta.env.BASE_URL || '/'
    const csvUrl = `${base}samples/${kind}.csv`
    const csvResponse = await fetch(csvUrl)
    if (!csvResponse.ok) throw new Error(`样例 ${kind}.csv 不可用（${csvResponse.status}）`)
    const csvBlob = await csvResponse.blob()
    const file = new File([csvBlob], `${kind}.csv`, { type: 'text/csv' })
    csvFile.value = file
    csvPreview.value = (await file.text()).slice(0, 1200)
    if (csvInput.value) {
      const dataTransfer = new DataTransfer()
      dataTransfer.items.add(file)
      csvInput.value.files = dataTransfer.files
    }
    if (kind === 'collide') {
      const attResponse = await fetch(`${base}samples/collide.attest.json`)
      if (!attResponse.ok) throw new Error('相同单元格样例的签认不可用')
      const normalized = normalizeAttestation(await attResponse.json())
      if (!normalized) throw new Error('样例签认无法识别')
      attestation.value = normalized
      attestFile.value = new File([JSON.stringify(normalized)], 'collide.attest.json', { type: 'application/json' })
      if (attestInput.value) {
        const dataTransfer = new DataTransfer()
        dataTransfer.items.add(attestFile.value)
        attestInput.value.files = dataTransfer.files
      }
    } else {
      attestation.value = null
      attestFile.value = null
      if (attestInput.value) attestInput.value.value = ''
    }
  } catch (error) {
    importError.value = error instanceof Error ? error.message : '静态样例载入失败'
  }
}

async function submitImport() {
  if (!csvFile.value) {
    importError.value = '请先选择一个旧清单 CSV 文件。'
    return
  }
  busy.value = true
  importError.value = ''
  importMessage.value = ''
  try {
    const bytes = new Uint8Array(await csvFile.value.arrayBuffer())
    const text = new TextDecoder('utf-8').decode(bytes)
    const { records } = csvToRecords(text)
    const result = await importOldManifest({
      fileName: csvFile.value.name,
      bytes,
      text,
      records,
      attestation: attestation.value,
    })
    if (!result.ok || !result.batch) {
      importError.value = result.message
      return
    }
    importMessage.value = result.message
    refresh()
    openBatch(result.batch.batchId)
  } catch (error) {
    importError.value = error instanceof Error ? `导入失败：${error.message}` : '导入失败'
  } finally {
    busy.value = false
  }
}

function reviewOne(item: HandoverItem) {
  const result = reviewItem(item.uid)
  actionMessage.value = result.message
  actionOk.value = result.ok
  refresh()
}

function reviewAll() {
  if (!currentBatch.value) return
  const result = reviewBatch(currentBatch.value.batchId)
  actionMessage.value = result.message
  actionOk.value = result.ok
  refresh()
}

function exportCsvOnly() {
  handbackError.value = ''
  handbackDone.value = ''
  try {
    downloadEntries('sink')
    handbackDone.value = '已按既有旧 CSV 方言导出 sink.csv，值班可继续阅读；该导出不包含来源签认。'
  } catch (error) {
    handbackError.value = error instanceof Error ? error.message : '导出失败'
  }
}

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function generateHandbackPackage() {
  handbackError.value = ''
  handbackDone.value = ''
  if (handbackRows.value.length === 0) {
    handbackError.value = '当前筛选范围没有记录，无法生成交回包。'
    return
  }
  busy.value = true
  try {
    const csv = entriesCsv('sink', handbackRows.value)
    const attestationDoc = await buildAttestation({
      fileName: csv.filename,
      csvContent: csv.content,
      rows: handbackRows.value,
    })
    // 先下载与签认校验和对应的实际 CSV，再下载侧车签认；两个文件请保存在同一目录。
    downloadTextFile(csv.filename, csv.content, 'text/csv;charset=utf-8')
    await delay(450)
    const sidecarName = attestationSidecarName(csv.filename)
    downloadTextFile(sidecarName, JSON.stringify(attestationDoc, null, 2), 'application/json;charset=utf-8')
    rememberAttestation(attestationDoc)
    handbackDone.value =
      `已生成并下载 ${csv.filename} 与 ${sidecarName}（签认 ${attestationDoc.attestId}，` +
      `SHA-256 ${attestationDoc.manifest.sha256.slice(0, 16)}…，覆盖 ${attestationDoc.records.length} 条原记录）。` +
      '请把两个文件保存在同一目录后交回；接收方导入 CSV 时选择该签认即可核实。'
    refresh()
  } catch (error) {
    handbackError.value = error instanceof Error ? `交回包生成失败：${error.message}` : '交回包生成失败'
  } finally {
    busy.value = false
  }
}

onMounted(() => {
  refresh()
  unsubscribe = subscribeHandover(() => refresh())
})

onUnmounted(() => {
  unsubscribe?.()
})
</script>
