.PHONY: install frontend build preview samples verify-budget verify-flow verify

install:
	cd frontend && npm ci

frontend:
	cd frontend && npm run dev

build:
	cd frontend && npm run build

# gzip 生产预览（vite preview 内置 gzip，监听 127.0.0.1:4173）
preview:
	cd frontend && npm run preview

# 重新生成普通文本 / 相同单元格静态样例（含与 CSV 字节一致的来源签认）
samples:
	node scripts/make-samples.cjs

# 48000 B 首屏脚本预算测量（需先 make preview，或用 BASE_URL 指定预览地址）
verify-budget:
	node scripts/measure-budget.cjs

# 两个浏览器工作区的旧清单导入与续办端到端验收（脚本会自行在 4180 起预览）
verify-flow:
	node scripts/verify-flow.cjs

verify: verify-budget verify-flow
