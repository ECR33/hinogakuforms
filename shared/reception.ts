// 受付コード（design.md §4）: 申込番号（内部連番・シート保存・QR payload は不変）を
// 参加者・受付人に見せるための「誤り耐性付き表示番号」。
//   書式: 8桁の数字 = 先頭1桁（テナント＋code から決まる 1–9）＋ 連番6桁ゼロ詰め ＋ Luhn チェックデジット1桁
//   例:   30001234 → 先頭 3（このフォームの識別子）/ 000123（連番123）/ 末尾 4（チェックデジット）
// ねらい:
//   - 入力誤りに耐性: Luhn チェックデジットで1桁打ち違い・ほぼ全ての隣接置換を検出
//   - 類推しにくい: 連番だけと比べ8桁＋フォームごとに先頭桁が変わる（URL 可知の tenant/code から決まる）
//   - Excel 耐性: 先頭桁は必ず 1–9（ゼロ詰めでも Excel が先頭 0 を落とさない）
//   - 表示の区切り: 4桁ずつハイフン（3001-2345）で区切って見せる（読み上げ・手書き伝達をしやすくするため）。
//     ハイフンは4–5桁目の間にのみ入り、末尾のチェックデジット（8桁目）とは混同されない。
//     保存・QR・内部照合は8桁の数字のまま。入力の受理は parse 時にハイフン・空白を除去してから
// 受付側の手入力照合は「Luhn 検証 → 先頭2–7桁目が連番」と復元する（先頭桁はフォーム識別なので復元には不要）。

/** 安定ハッシュ（djb2）。フォーム（tenant+code）ごとに先頭桁 1–9 を決める */
function formHash(tenant: string, code: string): number {
  let h = 5381
  const s = `${tenant}|${code}`
  for (let i = 0; i < s.length; i++) h = (Math.imul(h, 33) + s.charCodeAt(i)) >>> 0
  return h
}

/** このフォームの受付コード先頭桁（1–9。ゼロにならない） */
export function receptionPrefix(tenant: string, code: string): number {
  return (formHash(tenant, code) % 9) + 1
}

/** Luhn 検証（全桁が正しく組まれていれば true） */
export function luhnValid(code: string): boolean {
  let sum = 0
  let double = false
  for (let i = code.length - 1; i >= 0; i--) {
    let d = code.charCodeAt(i) - 48
    if (double) {
      d *= 2
      if (d > 9) d -= 9
    }
    sum += d
    double = !double
  }
  return sum % 10 === 0
}

/** 末尾に足して Luhn を成立させるチェックデジット（0–9） */
export function luhnCheckDigit(body: string): number {
  for (let c = 0; c <= 9; c++) {
    if (luhnValid(`${body}${c}`)) return c
  }
  return -1 // 到達しない（0–9 のどこかで必ず成立する）
}

/** 連番の表示幅（6桁・最大 999999 件/フォーム） */
export const RECEPTION_SEQ_WIDTH = 6

/** 申込番号（連番）→ 受付コード（8桁文字列）。範囲外なら ''（メール等では連番にフォールバックする）。
 *  prefixOverride: meta.reception_prefix で固定した先頭桁。event_code を変更しても受付コードを安定
 *  させたい場合（code 変更後の再オープン等）に、旧 code 由来の先頭桁を渡して既存の受付コードを
 *  無効化しないようにする。未指定なら従来どおり tenant+code から導く */
export function receptionCode(tenant: string, code: string, no: number, prefixOverride?: number | null): string {
  if (!Number.isInteger(no) || no < 1 || no > 10 ** RECEPTION_SEQ_WIDTH - 1) return ''
  const body = `${prefixOverride ?? receptionPrefix(tenant, code)}${String(no).padStart(RECEPTION_SEQ_WIDTH, '0')}`
  return `${body}${luhnCheckDigit(body)}`
}

/** 受付コードの表示書式: 8桁の数字 → 4桁ずつハイフン区切り（3001-2345）。8桁以外（連番フォールバック等）はそのまま返す */
export function formatReceptionCode(raw: string): string {
  return /^\d{8}$/.test(raw) ? `${raw.slice(0, 4)}-${raw.slice(4)}` : raw
}

/** 受付コード → 申込番号（連番）。4桁ずつハイフン区切り（3001-2345）・空白区切りも受理（旧8桁表記も互換）。
 *  書式・チェックデジット・先頭桁のいずれかが不一致なら null。
 *  prefixOverride: meta.reception_prefix（code 変更前の先頭桁で照合するための引数。未指定なら code 由来） */
export function parseReceptionCode(tenant: string, code: string, text: string, prefixOverride?: number | null): number | null {
  const s = String(text).trim().replace(/[-\s]/g, '')
  if (!/^\d{8}$/.test(s)) return null
  if (!luhnValid(s)) return null
  if (s.charCodeAt(0) - 48 !== (prefixOverride ?? receptionPrefix(tenant, code))) return null
  const no = Number(s.slice(1, 1 + RECEPTION_SEQ_WIDTH))
  return no >= 1 ? no : null
}