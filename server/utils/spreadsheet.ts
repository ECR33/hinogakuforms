// スプレッドシート ID の取り出し・検証（作成/複製エンドポイント共用）。
// Google Spreadsheet の URL から spreadsheetId を抜く（素の ID もそのまま通す）。
export const SPREADSHEET_ID_PATTERN = /^[A-Za-z0-9_-]{20,100}$/

export function extractSpreadsheetId(raw: string): string {
  const m = raw.match(/\/spreadsheets\/d\/([A-Za-z0-9_-]+)/)
  return m ? m[1] : raw.trim()
}