// 生成本机静态样例：普通文本清单 + 相同单元格清单（含与 CSV 字节校验和一致的来源签认）。
// 这是我们自己的构建工具，按旧 CSV 方言（与 frontend/src/api/local-service.ts 的 csvCell 一致）产出。
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')

const ROOT = path.resolve(__dirname, '..')
const TARGETS = [path.join(ROOT, 'samples'), path.join(ROOT, 'frontend', 'public', 'samples')]
for (const dir of TARGETS) fs.mkdirSync(dir, { recursive: true })

const HEADER = ['id', '汇点路径', '来源分支', '流经标记', '稿件标识', '经手编辑', '登记日期', '备注', 'status']

function csvCell(value) {
  let text = value === null || value === undefined ? '' : String(value)
  if (/^[=+@-]/.test(text)) text = `'${text}`
  return `"${text.replace(/"/g, '""')}"`
}

function buildCsv(rows) {
  const lines = [HEADER.map(csvCell).join(',')]
  for (const row of rows) lines.push(HEADER.map((field) => csvCell(row[field] ?? '')).join(','))
  return `﻿${lines.join('\n')}`
}

function writeSample(name, content) {
  const buffer = Buffer.from(content, 'utf8')
  for (const dir of TARGETS) {
    fs.writeFileSync(path.join(dir, name), buffer)
  }
  return buffer
}

const plainRows = [
  {
    id: 201, '汇点路径': '/sink/plain/201', '来源分支': '值班一班', '流经标记': '普通文本标签·北岭',
    '稿件标识': 'PLAIN-201', '经手编辑': '林值', '登记日期': '2026-12-01', '备注': '普通文本，无前缀无引号', status: '待确认',
  },
  {
    id: 202, '汇点路径': '/sink/plain/202', '来源分支': '值班二班', '流经标记': '现场简报-北岭步道开放',
    '稿件标识': 'PLAIN-202', '经手编辑': '陈默', '登记日期': '2026-12-02', '备注': '连字符在词中，不在首字符', status: '草稿',
  },
  {
    id: 203, '汇点路径': '/sink/plain/203', '来源分支': '值班一班', '流经标记': '静态样例普通标记',
    '稿件标识': 'PLAIN-203', '经手编辑': '林值', '登记日期': '2026-12-03', '备注': '已核对', status: '已确认',
  },
]

const collideRows = [
  {
    id: 7, '汇点路径': '/sink/handback/0007', '来源分支': '交回端一班', '流经标记': '+备用',
    '稿件标识': 'HB-COLLIDE-007', '经手编辑': '交回编辑A', '登记日期': '2026-12-08',
    '备注': '加号开头的备用标签（交回端真实原值）', status: '已确认',
  },
  {
    id: 8, '汇点路径': '/sink/handback/0008', '来源分支': '交回端一班', '流经标记': '+备援-巡检',
    '稿件标识': 'HB-COLLIDE-008', '经手编辑': '交回编辑A', '登记日期': '2026-12-08',
    '备注': '加号开头的备用标签', status: '待确认',
  },
  {
    id: 9, '汇点路径': '/sink/handback/0009', '来源分支': '交回端二班', '流经标记': '交回端普通记录',
    '稿件标识': 'HB-COLLIDE-009', '经手编辑': '周回', '登记日期': '2026-12-08',
    '备注': '普通文本', status: '草稿',
  },
]

const plainCsv = buildCsv(plainRows)
writeSample('plain.csv', plainCsv)

const collideCsv = buildCsv(collideRows)
const collideBuffer = writeSample('collide.csv', collideCsv)
const sha256 = crypto.createHash('sha256').update(collideBuffer).digest('hex')

const attestation = {
  kind: 'sink-source-attestation',
  version: 1,
  attestId: 'ATT-SAMPLE-COLLIDE-0001',
  createdAt: '2026-12-09T08:00:00.000Z',
  sourceLabel: '交回端工作台（静态样例）',
  manifest: {
    filename: 'collide.csv',
    sha256,
    bytes: collideBuffer.length,
    rowCount: collideRows.length,
    dialect: 'legacy-csv-quote-prefix-v1',
  },
  records: collideRows.map((row) => ({
    id: String(row.id),
    fields: { ...row },
    marker: row['流经标记'],
    status: row.status,
  })),
  note: '本签认与实际导出的 collide.csv 一同保存；id=7 的交回端原记录是 +备用，旧 CSV 单元格与带单引号的 +备用 相同。',
}
const attJson = `${JSON.stringify(attestation, null, 2)}\n`
for (const dir of TARGETS) fs.writeFileSync(path.join(dir, 'collide.attest.json'), attJson)

console.log('samples written:')
for (const dir of TARGETS) {
  console.log(' ', dir)
  for (const name of ['plain.csv', 'collide.csv', 'collide.attest.json']) {
    console.log('   ', name, fs.statSync(path.join(dir, name)).size, 'bytes')
  }
}
console.log('collide sha256:', sha256)
console.log('id7 marker cell contains:', JSON.stringify(collideCsv.split('\n')[1].split(',').find((cell) => cell.includes('备用'))))
