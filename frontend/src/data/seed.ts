import { MODULES } from './modules'
import type { ModuleMeta } from './types'
import type { EntryRow } from './types'

// 示例数据：首次打开时播种，之后浏览器里的改动优先，重置才会回到这份。
// 其余 17 个模块沿用「每模块 3 条样例」的旧底账，用紧凑生成器产出，
// 避免把几百行重复字面量放进首屏脚本；污点汇集需要 120 条旧记录，单独生成。

function pad4(value: number): string {
  return String(value).padStart(4, '0')
}

// 污点汇集的 120 条旧记录：确定性生成，流经标记里同时保留
// 普通文本、加号开头的备用标签、确实带一个单引号的标签三种原字面值。
function buildSinkSeed(): EntryRow[] {
  const statuses = ['草稿', '待确认', '已确认', '已撤回'] as const
  const rows: EntryRow[] = []
  for (let i = 1; i <= 120; i += 1) {
    const status = statuses[i % statuses.length]
    let marker: string
    if (i === 101) {
      marker = '+备用' // 加号开头的备用标签，工作台原字面值就是 +备用
    } else if (i === 102) {
      marker = "'+备用" // 本来就带一个单引号的标签，与上一条在旧 CSV 里会同单元格
    } else if (i % 9 === 0) {
      marker = `+备援-${pad4(i)}`
    } else if (i % 7 === 0) {
      marker = `'引注-${pad4(i)}`
    } else {
      marker = `旧标记-${pad4(i)}`
    }
    rows.push({
      id: i,
      status,
      pending: status === '草稿' || status === '待确认',
      abnormal: status === '待确认' && i % 5 === 0,
      汇点路径: `/sink/old/${pad4(i)}`,
      来源分支: `来源分支-${(i % 12) + 1}`,
      流经标记: marker,
      稿件标识: `SINK-OLD-${pad4(i)}`,
      经手编辑: `值班编辑-${(i % 6) + 1}`,
      登记日期: `2026-${String(7 + (i % 3)).padStart(2, '0')}-${String((i % 27) + 1).padStart(2, '0')}`,
      备注: i % 4 === 0 ? '旧清单留存，继续供值班阅读' : '静态旧记录',
    })
  }
  return rows
}

// 其余模块保持原有三条样例的字段取值规律（名称类字段统一为「<模块名>样例N」）。
function buildGenericSeed(meta: ModuleMeta): EntryRow[] {
  const statuses = ['草稿', '待确认', '已确认'] as const
  return [1, 2, 3].map((n) => {
    const row: EntryRow = {
      id: n,
      status: statuses[n - 1],
      pending: n !== 3,
      abnormal: n === 2,
    }
    for (const field of meta.fields) {
      if (meta.key === 'form' && field === '表单编号') {
        row[field] = `FORM-000${n}`
      } else if (field === '登记日期') {
        row[field] = `2026-09-0${n}`
      } else {
        row[field] = `${meta.name}样例${n}`
      }
    }
    return row
  })
}

export const SEED_ROWS: Record<string, EntryRow[]> = Object.fromEntries(
  MODULES.map((meta) => [meta.key, meta.key === 'sink' ? buildSinkSeed() : buildGenericSeed(meta)]),
)
