<template>
  <section class="handover-panel" data-testid="handover-section" aria-label="旧清单移交续办">
    <header class="handover-head">
      <div class="handover-title">
        <h3>旧清单导入 · 移交续办</h3>
        <p>
          导入的旧清单只生成移交件与接收台账，<strong>不改写本工作台原有登记</strong>。
          只有取得明确源记录（来源签认或无歧义清单原文）、且签认件完成两个原值复核的移交件才能续办；
          相同编号的接收区记录不能互相代办。
        </p>
      </div>
      <div class="page-actions handover-actions">
        <button class="btn primary" data-testid="open-import" type="button" @click="openCenter('import')">
          旧清单导入
        </button>
        <button class="btn" data-testid="open-handback" type="button" @click="openCenter('handback')">
          交回签认
        </button>
        <button class="btn" data-testid="open-ledger" type="button" @click="openCenter('ledger')">
          接收台账·按来源查回
        </button>
      </div>
    </header>

    <p v-if="notice" class="handover-notice" :class="noticeOk ? 'notice-ok' : 'notice-err'" role="status" data-testid="handover-notice">
      {{ notice }}
    </p>

    <div v-if="!items.length" class="handover-empty" data-testid="handover-empty">
      还没有导入旧清单。交回端可在「交回签认」窗口导出与实际文件一同保存的来源签认；
      接收方点击「旧清单导入」，只提交一次选中的旧 CSV（可同时选择签认文件）。
    </div>

    <div v-else class="table-scroll">
      <table class="data-table handover-table">
        <thead>
          <tr>
            <th>清单编号</th>
            <th>来源文件</th>
            <th>清单单元格（旧 CSV 原文）</th>
            <th>交回端真实原值</th>
            <th>接收区同编号原值</th>
            <th>来源依据 / 状态</th>
            <th>办理</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="item in items"
            :key="item.uid"
            :data-testid="`handover-item-${item.uid}`"
            :data-batch-id="item.batchId"
            :data-source-file="item.sourceFile"
            :data-source-row="item.sourceRowId"
          >
            <td class="mono">#{{ item.sourceRowId }}</td>
            <td>{{ item.sourceFile }}</td>
            <td><code class="literal" data-testid="section-csv-value">{{ item.csvMarker || '—' }}</code></td>
            <td>
              <code v-if="item.sourceMarker !== null" class="literal literal-source">{{ item.sourceMarker || '（空）' }}</code>
              <span v-else class="muted-text">无签认源记录</span>
            </td>
            <td>
              <code v-if="item.receiverMarker !== null" class="literal">{{ item.receiverMarker || '（空）' }}</code>
              <span v-else class="muted-text">接收区无同编号记录</span>
            </td>
            <td>
              <span class="badge" :class="evidenceBadgeClass(item)">{{ evidenceLabel(item) }}</span>
              <span class="badge" :class="transferBadgeClass(item)" style="margin-top:4px">{{ transferLabel(item) }}</span>
              <div v-if="item.receiptId" class="receipt-id mono" data-testid="section-receipt-id">{{ item.receiptId }}</div>
            </td>
            <td class="row-actions">
              <button
                v-if="item.transfer !== 'confirmed'"
                class="btn small"
                type="button"
                :data-testid="`continue-${item.uid}`"
                :data-source-row="item.sourceRowId"
                :data-batch-id="item.batchId"
                @click="continueItem(item)"
              >
                续办
              </button>
              <button
                v-if="item.evidence === 'attestation' && item.review === 'none'"
                class="link"
                type="button"
                :data-testid="`goto-batch-${item.batchId}`"
                @click="openCenter('batch', item.batchId)"
              >
                打开原导入复核
              </button>
              <span v-else-if="item.transfer === 'confirmed'" class="badge done">已确认移交</span>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>

<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'

import { openCenter } from '@/sink/center-ui'
import {
  continueHandover,
  listItems,
  subscribeHandover,
  type HandoverItem,
} from '@/sink/handover-store'

const items = ref<HandoverItem[]>([])
const notice = ref('')
const noticeOk = ref(false)
let unsubscribe: (() => void) | null = null

function refresh() {
  items.value = listItems()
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

function continueItem(item: HandoverItem) {
  const result = continueHandover(item.uid)
  notice.value = result.message
  noticeOk.value = result.ok
  refresh()
}

onMounted(() => {
  refresh()
  unsubscribe = subscribeHandover(refresh)
})

onUnmounted(() => {
  unsubscribe?.()
})
</script>
