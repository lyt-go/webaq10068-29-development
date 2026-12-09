import { reactive } from 'vue'

// 旧清单中心的打开状态。WorkbenchView 常驻一个异步组件，
// 只有 open=true 时才真正加载导入/签认/台账代码块。
export type CenterView = 'import' | 'records' | 'batch' | 'ledger' | 'handback'

export const centerUi = reactive({
  open: false,
  view: 'import' as CenterView,
  batchId: '',
})

export function openCenter(view: CenterView = 'import', batchId = ''): void {
  centerUi.view = view
  centerUi.batchId = batchId
  centerUi.open = true
}

export function closeCenter(): void {
  centerUi.open = false
}
