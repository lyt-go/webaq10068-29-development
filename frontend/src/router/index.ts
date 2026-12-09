import { ref } from 'vue'

// 极简历史路由：整个看板只有「运营概览」与「/:moduleKey」两类页面。
// 不引入 vue-router，把运行时脚本压到现场 48000 B 预算以内；
// 路由仍使用 History API，/sink 这类深链由生产预览的 SPA 回退返回 index.html。

export const currentPath = ref<string>(
  typeof window === 'undefined' ? '/' : window.location.pathname,
)

export function normalizePath(path: string): string {
  const value = path || '/'
  if (value.length > 1) return value.replace(/\/+$/, '')
  return value
}

export function moduleKeyFromPath(path: string): string {
  const normalized = normalizePath(path)
  if (normalized === '/') return 'overview'
  return decodeURIComponent(normalized.replace(/^\//, ''))
}

export function navigate(path: string): void {
  const target = normalizePath(path)
  if (typeof window === 'undefined') {
    currentPath.value = target
    return
  }
  if (normalizePath(window.location.pathname) !== target) {
    window.history.pushState({}, '', target)
    window.scrollTo({ top: 0 })
  }
  currentPath.value = target
}

export function startRouter(): () => void {
  const onPopState = () => {
    currentPath.value = normalizePath(window.location.pathname)
  }
  window.addEventListener('popstate', onPopState)
  return () => window.removeEventListener('popstate', onPopState)
}
