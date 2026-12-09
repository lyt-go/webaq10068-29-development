import { listRows } from '@/data/local-store'
import { moduleMeta } from '@/data/modules'
import type { EntryRow } from '@/data/types'

// 污点汇集「旧清单导入 + 续办」领域层。
// 所有移交件、签认与接收台账都保存在独立 localStorage 键里，
// 任何导入/复核/续办都不会改写 script-guard-desk:entries 中接收区的原有登记。

export const HANDOVER_STORAGE_KEY = 'script-guard-desk:sink-handover:v1'
export const HANDOVER_CHANGE_EVENT = 'sink-handover-change'

export type MarkerShape = 'plain' | 'plus' | 'quote-trigger' | 'collapsed'

export type EvidenceKind = 'attestation' | 'csv-plain' | 'none'
export type ReviewState = 'none' | 'reviewed'
export type TransferState = 'blocked' | 'ready' | 'confirmed'
export type BatchStatus = '待复核' | '待来源核对' | '可续办' | '已完成'

export interface AttestationRecord {
  id: string
  fields: Record<string, string>
  marker: string
  status?: string
}

export interface SourceAttestation {
  kind: string
  version: number
  attestId: string
  createdAt: string
  sourceLabel: string
  manifest: {
    filename: string
    sha256: string
    bytes: number
    rowCount: number
    dialect: string
  }
  records: AttestationRecord[]
}

export interface HandoverItem {
  uid: string
  batchId: string
  sourceFile: string
  fileHash: string
  sourceRowId: string
  csvFields: Record<string, string>
  csvMarker: string
  sourceFields: Record<string, string> | null
  sourceMarker: string | null
  receiverFields: Record<string, string> | null
  receiverMarker: string | null
  markerShape: MarkerShape
  evidence: EvidenceKind
  review: ReviewState
  transfer: TransferState
  createdAt: string
  confirmedAt?: string
  receiptId?: string
}

export interface ImportBatch {
  batchId: string
  fileHash: string
  fileName: string
  fileBytes: number
  importedAt: string
  rowCount: number
  attestationId?: string
  attestationMatched: boolean
  status: BatchStatus
}

export interface Receipt {
  receiptId: string
  batchId: string
  fileHash: string
  sourceFile: string
  attestationId?: string
  sourceLabel: string
  sourceRowId: string
  sourceMarker: string
  receiverMarker?: string
  itemUid: string
  confirmedAt: string
}

interface HandoverDB {
  batches: ImportBatch[]
  items: HandoverItem[]
  receipts: Receipt[]
  attestations: SourceAttestation[]
}

export interface ImportResult {
  ok: boolean
  message: string
  batch?: ImportBatch
  items?: HandoverItem[]
  duplicate?: boolean
}

const emptyDB = (): HandoverDB => ({ batches: [], items: [], receipts: [], attestations: [] })

let dbCache: HandoverDB | null = null

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

export function loadDB(): HandoverDB {
  if (dbCache) return dbCache
  if (typeof window === 'undefined' || !window.localStorage) {
    dbCache = emptyDB()
    return dbCache
  }
  const raw = window.localStorage.getItem(HANDOVER_STORAGE_KEY)
  if (!raw) {
    dbCache = emptyDB()
    return dbCache
  }
  try {
    const parsed = JSON.parse(raw) as Partial<HandoverDB>
    dbCache = {
      batches: parsed.batches ?? [],
      items: parsed.items ?? [],
      receipts: parsed.receipts ?? [],
      attestations: parsed.attestations ?? [],
    }
  } catch {
    dbCache = emptyDB()
  }
  return dbCache
}

function saveDB(db: HandoverDB): void {
  dbCache = db
  if (typeof window !== 'undefined' && window.localStorage) {
    window.localStorage.setItem(HANDOVER_STORAGE_KEY, JSON.stringify(db))
  }
  emitChange()
}

export function emitChange(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(HANDOVER_CHANGE_EVENT))
  }
}

export function subscribeHandover(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => {}
  window.addEventListener(HANDOVER_CHANGE_EVENT, listener)
  return () => window.removeEventListener(HANDOVER_CHANGE_EVENT, listener)
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as BufferSource)
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
}

export function shortHash(hash: string): string {
  return hash.slice(0, 12)
}

function randomSuffix(): string {
  return Math.random().toString(36).slice(2, 8)
}

function timestampId(prefix: string): string {
  const now = new Date()
  const pad = (value: number) => String(value).padStart(2, '0')
  const stamp =
    `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}` +
    `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
  return `${prefix}-${stamp}-${randomSuffix()}`
}

// 字面量形态判定：工作台里的原字面值与旧 CSV 折叠后的单元格要分开看。
export function classifyLiteral(marker: string): MarkerShape {
  if (marker.startsWith("'") && /^'[=+@-]/.test(marker)) return 'quote-trigger'
  if (/^[=+@-]/.test(marker)) return 'plus'
  return 'plain'
}

// 旧 CSV 解析出来的单元格若长成「前导单引号 + 触发符」，
// 它既可能来自被旧导出器补了引号的 +备用，也可能来自本来就带引号的 '+备用。
export function isCollapsedCell(csvMarker: string): boolean {
  return /^'[=+@-]/.test(csvMarker)
}

const SINK_FIELDS = moduleMeta('sink').fields

function sinkFieldMap(row: EntryRow): Record<string, string> {
  return Object.fromEntries(SINK_FIELDS.map((field) => [field, String(row[field] ?? '')]))
}

// 接收区（当前浏览器工作台）里同编号的真实登记快照；只读取，不回写。
export function snapshotReceiverRow(sourceRowId: string): {
  fields: Record<string, string>
  marker: string
} | null {
  const row = listRows('sink').find((item) => String(item.id) === String(sourceRowId))
  if (!row) return null
  const fields = sinkFieldMap(row)
  return { fields, marker: fields['流经标记'] ?? '' }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : null
}

function pickString(...values: unknown[]): string {
  for (const value of values) {
    if (typeof value === 'string' && value.trim() !== '') return value
    if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  }
  return ''
}

// 签认文件允许不同写法：以参考实现产出的结构为准，同时兼容常见别名字段。
export function normalizeAttestation(input: unknown): SourceAttestation | null {
  const root = asRecord(input)
  if (!root) return null
  const manifestRaw = asRecord(root.manifest ?? root.file ?? root.meta) ?? {}
  const hash = pickString(
    manifestRaw.sha256,
    manifestRaw.hash,
    manifestRaw.fileSha256,
    root.sha256,
    root.fileHash,
  ).toLowerCase()
  const filename = pickString(manifestRaw.filename, manifestRaw.fileName, root.fileName, root.filename)
  const recordsRaw = Array.isArray(root.records)
    ? root.records
    : Array.isArray(root.items)
      ? root.items
      : Array.isArray(root.sourceRecords)
        ? root.sourceRecords
        : []
  if (!hash || recordsRaw.length === 0) return null

  const records: AttestationRecord[] = recordsRaw
    .map((entry): AttestationRecord | null => {
      const record = asRecord(entry)
      if (!record) return null
      const id = pickString(record.id, record.rowId, record.number, record.编号)
      if (!id) return null
      const fieldsRaw = asRecord(record.fields) ?? asRecord(record.values) ?? {}
      const fields: Record<string, string> = {}
      for (const [key, value] of Object.entries(fieldsRaw)) {
        fields[key] = typeof value === 'string' ? value : pickString(value)
      }
      const marker = pickString(
        fields['流经标记'],
        record.marker,
        record.original,
        record.value,
        record.流经标记,
      )
      if (marker && !fields['流经标记']) fields['流经标记'] = marker
      const status = pickString(record.status)
      return { id, fields, marker, ...(status ? { status } : {}) }
    })
    .filter((entry): entry is AttestationRecord => entry !== null)

  if (records.length === 0) return null

  return {
    kind: pickString(root.kind, 'sink-source-attestation'),
    version: Number(root.version ?? 1) || 1,
    attestId: pickString(root.attestId, root.id, root.signId) || timestampId('ATT'),
    createdAt: pickString(root.createdAt, root.savedAt, root.time) || new Date().toISOString(),
    sourceLabel: pickString(root.sourceLabel, root.source, root.workspace, '交回端工作台'),
    manifest: {
      filename,
      sha256: hash,
      bytes: Number(manifestRaw.bytes ?? root.bytes ?? 0) || 0,
      rowCount: Number(manifestRaw.rowCount ?? records.length) || records.length,
      dialect: pickString(manifestRaw.dialect, 'legacy-csv-quote-prefix-v1'),
    },
    records,
  }
}

export function attestationSidecarName(csvFilename: string): string {
  return `${csvFilename.replace(/\.csv$/i, '')}.attest.json`
}

// 交回窗口：用与导出按钮完全相同的旧 CSV 内容计算校验和并写签认。
export async function buildAttestation(options: {
  fileName: string
  csvContent: string
  rows: EntryRow[]
  sourceLabel?: string
}): Promise<SourceAttestation> {
  const bytes = new TextEncoder().encode(options.csvContent)
  const sha256 = await sha256Hex(bytes)
  return {
    kind: 'sink-source-attestation',
    version: 1,
    attestId: timestampId('ATT'),
    createdAt: new Date().toISOString(),
    sourceLabel: options.sourceLabel || '交回端工作台',
    manifest: {
      filename: options.fileName,
      sha256,
      bytes: bytes.length,
      rowCount: options.rows.length,
      dialect: 'legacy-csv-quote-prefix-v1',
    },
    records: options.rows.map((row) => {
      const fields = sinkFieldMap(row)
      return { id: String(row.id), fields, marker: fields['流经标记'] ?? '', status: String(row.status) }
    }),
  }
}

export function rememberAttestation(attestation: SourceAttestation): void {
  const db = loadDB()
  const index = db.attestations.findIndex((item) => item.attestId === attestation.attestId)
  if (index >= 0) db.attestations[index] = attestation
  else db.attestations.push(attestation)
  saveDB(db)
}

export function findAttestationByHash(fileHash: string): SourceAttestation | null {
  const hash = fileHash.toLowerCase()
  return loadDB().attestations.find((att) => att.manifest.sha256.toLowerCase() === hash) ?? null
}

export function getAttestation(attestId?: string): SourceAttestation | null {
  if (!attestId) return null
  return loadDB().attestations.find((att) => att.attestId === attestId) ?? null
}

export function listBatches(): ImportBatch[] {
  return [...loadDB().batches].sort((a, b) => (a.importedAt < b.importedAt ? 1 : -1))
}

export function getBatch(batchId: string): ImportBatch | null {
  return loadDB().batches.find((batch) => batch.batchId === batchId) ?? null
}

export function listItems(batchId?: string): HandoverItem[] {
  const items = loadDB().items
  const filtered = batchId ? items.filter((item) => item.batchId === batchId) : items
  return [...filtered].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
}

export function getItem(uid: string): HandoverItem | null {
  return loadDB().items.find((item) => item.uid === uid) ?? null
}

export function listReceipts(sourceQuery = ''): Receipt[] {
  const query = sourceQuery.trim().toLowerCase()
  const receipts = [...loadDB().receipts].sort((a, b) => (a.confirmedAt < b.confirmedAt ? 1 : -1))
  if (!query) return receipts
  return receipts.filter((receipt) =>
    [receipt.sourceFile, receipt.attestationId ?? '', receipt.batchId, receipt.sourceMarker, receipt.sourceLabel, receipt.sourceRowId]
      .join('\n')
      .toLowerCase()
      .includes(query),
  )
}

function recomputeBatchStatus(db: HandoverDB, batchId: string): void {
  const batch = db.batches.find((item) => item.batchId === batchId)
  if (!batch) return
  const items = db.items.filter((item) => item.batchId === batchId)
  if (items.length > 0 && items.every((item) => item.transfer === 'confirmed')) {
    batch.status = '已完成'
  } else if (items.some((item) => item.transfer === 'blocked' && item.evidence === 'attestation')) {
    batch.status = '待复核'
  } else if (items.some((item) => item.transfer === 'blocked')) {
    batch.status = '待来源核对'
  } else {
    batch.status = '可续办'
  }
}

// 导入只登记移交件，不触碰接收区 entries；同一文件哈希重复提交直接返回既有批次。
export async function importOldManifest(options: {
  fileName: string
  bytes: Uint8Array
  text: string
  records: Record<string, string>[]
  attestation?: SourceAttestation | null
}): Promise<ImportResult> {
  const fileHash = await sha256Hex(options.bytes)
  const db = loadDB()

  const existing = db.batches.find((batch) => batch.fileHash === fileHash)
  if (existing) {
    return {
      ok: true,
      duplicate: true,
      message: `同一清单「${existing.fileName}」已经交回登记过（批次 ${existing.batchId}），未重复生成移交件或接收记录。`,
      batch: clone(existing),
      items: clone(db.items.filter((item) => item.batchId === existing.batchId)),
    }
  }

  if (options.records.length === 0) {
    return { ok: false, message: '旧清单里没有可识别的数据行（需要表头包含 id 与污点汇集字段）。' }
  }

  let attestation = options.attestation ?? null
  if (attestation) {
    if (attestation.manifest.sha256.toLowerCase() !== fileHash) {
      return {
        ok: false,
        message: `来源签认校验和与所选清单不一致：签认指向 ${shortHash(attestation.manifest.sha256)}，当前文件为 ${shortHash(fileHash)}。请确认签认与实际导出的 CSV 一同保存、未被改动。`,
      }
    }
    const remembered = db.attestations.find((att) => att.attestId === attestation?.attestId)
    if (!remembered) db.attestations.push(attestation)
  } else {
    attestation = db.attestations.find((att) => att.manifest.sha256.toLowerCase() === fileHash) ?? null
  }

  const batchId = timestampId('B')
  const now = new Date().toISOString()
  const items: HandoverItem[] = []

  for (const csvRecord of options.records) {
    const sourceRowId = pickString(csvRecord.id, csvRecord['编号'])
    if (!sourceRowId) continue
    const csvMarker = csvRecord['流经标记'] ?? ''
    const attRecord = attestation?.records.find((record) => record.id === sourceRowId) ?? null
    const sourceFields = attRecord ? { ...attRecord.fields } : null
    const sourceMarker = attRecord ? attRecord.marker || sourceFields?.['流经标记'] || '' : null
    const receiver = snapshotReceiverRow(sourceRowId)

    const collapsed = isCollapsedCell(csvMarker)
    let evidence: EvidenceKind
    if (attRecord && sourceMarker !== null && sourceMarker !== '') evidence = 'attestation'
    else if (collapsed) evidence = 'none'
    else evidence = 'csv-plain'

    // 签认件要等接收方看到两个原值并复核；折叠且无签认的件缺少明确源记录；
    // 只有无歧义的清单原文可以直接续办。
    const transfer: TransferState =
      evidence === 'csv-plain' ? 'ready' : 'blocked'
    const markerShape: MarkerShape = collapsed ? 'collapsed' : classifyLiteral(csvMarker)

    items.push({
      uid: `${batchId}-r${sourceRowId}`,
      batchId,
      sourceFile: options.fileName,
      fileHash,
      sourceRowId,
      csvFields: { ...csvRecord },
      csvMarker,
      sourceFields,
      sourceMarker: sourceMarker || null,
      receiverFields: receiver?.fields ?? null,
      receiverMarker: receiver?.marker ?? null,
      markerShape,
      evidence,
      review: 'none',
      transfer,
      createdAt: now,
    })
  }

  if (items.length === 0) {
    return { ok: false, message: '旧清单的数据行缺少编号（id），无法与来源签认和工作台记录对应。' }
  }

  const batch: ImportBatch = {
    batchId,
    fileHash,
    fileName: options.fileName,
    fileBytes: options.bytes.length,
    importedAt: now,
    rowCount: items.length,
    attestationId: attestation?.attestId,
    attestationMatched: Boolean(attestation),
    status: '待复核',
  }
  db.batches.push(batch)
  db.items.push(...items)
  recomputeBatchStatus(db, batchId)
  saveDB(db)

  const attestedCount = items.filter((item) => item.evidence === 'attestation').length
  const blockedCount = items.filter((item) => item.transfer === 'blocked').length
  const message = attestation
    ? `已导入「${options.fileName}」：${items.length} 个编号，${attestedCount} 笔已匹配来源签认。${blockedCount > 0 ? '请打开原导入核对交回依据与两个真实原值并复核，再到汇集页续办。' : '可直接在汇集页续办。'}`
    : `已导入「${options.fileName}」：${items.length} 个编号。${blockedCount > 0 ? '其中旧 CSV 折叠单元格缺少来源签认，暂不能续办；请补入与清单一同保存的来源签认。' : '清单原文即为明确源记录，可在汇集页续办。'}`

  return { ok: true, message, batch: clone(batch), items: clone(items) }
}

// 接收方在实际看到两个原值之后做逐笔复核，开放同一笔首次移交。
export function reviewItem(uid: string): ActionOutcome {
  const db = loadDB()
  const item = db.items.find((entry) => entry.uid === uid)
  if (!item) return { ok: false, message: '没有找到对应的移交件。' }
  item.review = 'reviewed'
  if (item.evidence === 'attestation' && item.transfer === 'blocked') {
    item.transfer = 'ready'
  }
  recomputeBatchStatus(db, item.batchId)
  saveDB(db)
  return { ok: true, message: `编号 ${item.sourceRowId} 已完成原值复核，首次移交已开放。` }
}

export function reviewBatch(batchId: string): ActionOutcome {
  const db = loadDB()
  const items = db.items.filter((item) => item.batchId === batchId && item.evidence === 'attestation' && item.review === 'none')
  if (items.length === 0) return { ok: false, message: '该批次没有待复核的签认移交件。' }
  for (const item of items) {
    item.review = 'reviewed'
    if (item.transfer === 'blocked') item.transfer = 'ready'
  }
  recomputeBatchStatus(db, batchId)
  saveDB(db)
  return { ok: true, message: `批次 ${batchId} 的 ${items.length} 笔签认移交已全部复核并开放。` }
}

export interface ActionOutcome {
  ok: boolean
  message: string
  receipt?: Receipt
}

// 从汇集页对移交件尝试办理：只有已取得明确源记录且（签认件）已复核的项目可以继续。
// 绝不按相同编号去改写或代办接收区原有记录。
export function continueHandover(uid: string): ActionOutcome {
  const db = loadDB()
  const item = db.items.find((entry) => entry.uid === uid)
  if (!item) return { ok: false, message: '没有找到对应的移交件。' }

  if (item.transfer === 'confirmed' && item.receiptId) {
    const receipt = db.receipts.find((entry) => entry.receiptId === item.receiptId)
    return { ok: true, message: `编号 ${item.sourceRowId} 的移交已确认接收（${item.receiptId}），不重复办理。`, receipt }
  }

  if (item.transfer !== 'ready') {
    if (item.evidence === 'attestation') {
      return {
        ok: false,
        message:
          `编号 ${item.sourceRowId} 已有交回签认，但接收方尚未复核。请从「旧清单导入」打开原导入，` +
          '查看交回依据以及交回端、接收区两个真实原值，完成复核后再从原事项续办。',
      }
    }
    return {
      ok: false,
      message: `编号 ${item.sourceRowId} 是旧 CSV 折叠单元格且没有匹配的来源签认，未取得明确源记录，不能由同编号的接收区记录代办。`,
    }
  }

  const receipt: Receipt = {
    receiptId: timestampId('RCV'),
    batchId: item.batchId,
    fileHash: item.fileHash,
    sourceFile: item.sourceFile,
    attestationId: getBatch(item.batchId)?.attestationId,
    sourceLabel: getAttestation(getBatch(item.batchId)?.attestationId)?.sourceLabel ?? '交回端工作台',
    sourceRowId: item.sourceRowId,
    sourceMarker: item.sourceMarker ?? item.csvMarker,
    receiverMarker: item.receiverMarker ?? undefined,
    itemUid: item.uid,
    confirmedAt: new Date().toISOString(),
  }
  item.transfer = 'confirmed'
  item.confirmedAt = receipt.confirmedAt
  item.receiptId = receipt.receiptId
  db.receipts.push(receipt)
  recomputeBatchStatus(db, item.batchId)
  saveDB(db)
  return {
    ok: true,
    message: `编号 ${item.sourceRowId} 的源记录已续办完成，生成接收记录 ${receipt.receiptId}；接收区原有登记未改动。`,
    receipt,
  }
}
