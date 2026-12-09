// 旧 CSV 按纯文本解析：支持 BOM、双引号包裹、"" 转义、CRLF/LF。
// 这里只做文本切分，绝不把任何单元格内容当作公式、HTML 或脚本执行。

export function parseCsvText(input: string): string[][] {
  let text = input
  if (text.charCodeAt(0) === 0xfeff) {
    text = text.slice(1)
  }

  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let inQuotes = false

  const pushField = () => {
    row.push(field)
    field = ''
  }
  const pushRow = () => {
    pushField()
    rows.push(row)
    row = []
  }

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i]
    if (inQuotes) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i += 1
        } else {
          inQuotes = false
        }
      } else {
        field += char
      }
      continue
    }
    if (char === '"') {
      inQuotes = true
    } else if (char === ',') {
      pushField()
    } else if (char === '\n') {
      pushRow()
    } else if (char === '\r') {
      if (text[i + 1] === '\n') i += 1
      pushRow()
    } else {
      field += char
    }
  }
  if (field.length > 0 || row.length > 0) {
    pushRow()
  }

  // 去掉完全空白的行（文件末尾换行等）。
  return rows.filter((cells) => !(cells.length === 1 && cells[0].trim() === ''))
}

export type CsvRecord = Record<string, string>

export function csvToRecords(input: string): { headers: string[]; records: CsvRecord[] } {
  const matrix = parseCsvText(input)
  if (matrix.length === 0) return { headers: [], records: [] }
  const headers = matrix[0].map((header) => header.trim())
  const records = matrix.slice(1).map((cells) => {
    const record: CsvRecord = {}
    headers.forEach((header, index) => {
      if (header) record[header] = cells[index] ?? ''
    })
    return record
  })
  return { headers, records }
}
