<template>
  <div class="app-shell">
    <aside class="app-side">
      <h1 class="app-title">脚本拦截看板</h1>
      <nav class="nav-list" aria-label="业务模块">
        <a
          v-for="item in navItems"
          :key="item.path"
          :href="item.path"
          class="nav-item"
          :class="{ 'router-link-active': activeKey === item.key }"
          :data-testid="`nav-${item.key}`"
          @click="go(item.path, $event)"
        >
          {{ item.label }}
        </a>
      </nav>
    </aside>
    <main class="app-main">
      <header class="app-head">
        <span class="head-desc">登记跨域脚本拦截规则，核对启用前后的请求过滤及安全风险处置。</span>
      </header>
      <Overview v-if="activeKey === 'overview'" :key="'overview'" />
      <WorkbenchView v-else :key="activeKey" :module-key="activeKey" />
    </main>
  </div>
</template>

<script setup lang="ts">
import { computed, defineAsyncComponent } from 'vue'

import { currentPath, moduleKeyFromPath, navigate } from './router'

// 视图级懒加载：首屏（含污点汇集登记表单）只加载运行时与工作台主块，
// 旧清单导入/交回签认等重型交互在打开对应窗口时才拉取。
const Overview = defineAsyncComponent(() => import('@/views/Overview.vue'))
const WorkbenchView = defineAsyncComponent(() => import('@/views/WorkbenchView.vue'))

const navItems = [
  { key: 'overview', label: '运营概览', path: '/' },
  { key: 'filtr', label: '拦截规则', path: '/filtr' },
  { key: 'domain', label: '跨域白名单', path: '/domain' },
  { key: 'script', label: '脚本标签', path: '/script' },
  { key: 'csp', label: 'CSP策略', path: '/csp' },
  { key: 'violation', label: '违规事件', path: '/violation' },
  { key: 'inject', label: '注入检测', path: '/inject' },
  { key: 'sandbox', label: '沙箱隔离', path: '/sandbox' },
  { key: 'iframe', label: '内嵌框架', path: '/iframe' },
  { key: 'cookie', label: 'Cookie策略', path: '/cookie' },
  { key: 'redirect', label: '重定向链', path: '/redirect' },
  { key: 'form', label: '表单提交', path: '/form' },
  { key: 'storage', label: '存储审计', path: '/storage' },
  { key: 'worker', label: 'Worker审查', path: '/worker' },
  { key: 'eval', label: 'eval追踪', path: '/eval' },
  { key: 'nav', label: '导航策略', path: '/nav' },
  { key: 'protoc', label: '协议检查', path: '/protoc' },
  { key: 'hash', label: '资源哈希', path: '/hash' },
  { key: 'sink', label: '污点汇集', path: '/sink' },
]

const activeKey = computed(() => moduleKeyFromPath(currentPath.value))

function go(path: string, event: MouseEvent) {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return
  event.preventDefault()
  navigate(path)
}
</script>
