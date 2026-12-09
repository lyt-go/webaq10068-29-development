import { moduleMeta } from '@/data/modules'
import type { EntryRow } from '@/data/types'

// 运行时领域适配器：字段、必填项、动作与流转目标的集中事实源是
// src/data/modules.ts（各模块元数据），这里按同一套规则提供 validate / actionTarget。
// src/domain/<模块>.ts 保留各模块更细的格式校验与快照规则，作为规则参考与类型检查对象；
// 首屏（污点汇集）只需要必填校验与动作目标，走元数据适配器即可，避免把 18 个模块的
// 规则实现全部打进首屏脚本。

export interface DomainAdapter {
  validate(values: Record<string, string>): string[]
  actionTarget(action: string): string | undefined
  domainSnapshot(rows: EntryRow[]): {
    module: string
    entity: string
    artifact: string
    count: number
    abnormal: number
    byStatus: Record<string, number>
  }
}

export function domainFor(key: string): DomainAdapter {
  const meta = moduleMeta(key)
  return {
    validate(values) {
      // 与各 domain/<模块>.ts 的 REQUIRED_FIELDS 一致：前三个业务字段必填。
      return meta.fields.slice(0, 3).filter((field) => !values[field]?.trim())
    },
    actionTarget(action) {
      return meta.actionTargets[action]
    },
    domainSnapshot(rows) {
      return {
        module: meta.key,
        entity: meta.entity,
        artifact: `${meta.entity}状态记录`,
        count: rows.length,
        abnormal: rows.filter((row) => row.abnormal).length,
        byStatus: Object.fromEntries(
          meta.statuses.map((status) => [status, rows.filter((row) => row.status === status).length]),
        ),
      }
    },
  }
}
