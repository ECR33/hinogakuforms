// 新規フォームの初期シート行（design.md §3: 最小限。項目・カードは編集画面で追加する。テンプレ書き込みはしない）。
// meta / form / options / submission / repeats の初期行を作る。
import { DEFAULT_CLOSED_TEXT, DEFAULT_INVITE_TEXT, FORM_HEADER, FRAME_IF_PREFIX, FRAME_IN_PREFIX, OPTIONS_HEADER, type MailKind } from './schema'
import { repeatHeader, submissionHeader } from './rows'

export const EVENT_TABS = ['meta', 'form', 'options', 'submission', 'repeats']

export function seedMeta(title: string, receptionPrefix?: number | null, brand?: { name: string; iconUrl: string }): Array<{ key: string; value: string }> {
  return [
    { key: 'title', value: title },
    { key: 'description', value: '' },
    { key: 'status', value: 'draft' },
    { key: 'deadline', value: '' },
    { key: 'thankyou_text', value: '申し込みを受け付けました。当日はこのQR（または受付コード）で受付します。' },
    { key: 'closed_text', value: DEFAULT_CLOSED_TEXT },
    { key: 'max_repeat_rows', value: '' },
    { key: 'send_mail', value: 'false' },
    { key: 'mail_from', value: '' },
    { key: 'mail_kind', value: 'invitation' },
    { key: 'invite_text', value: DEFAULT_INVITE_TEXT },
    { key: 'correction_days', value: '' },
    // 受付コードの先頭桁（1–9）。作成時に固定し、code 変更後も受付コードを安定させる（shared/reception.ts）。
    // 未指定なら行自体を書かず、従来どおり code 由来にフォールバックする（既存フォームとの互換）
    { key: 'reception_prefix', value: receptionPrefix === null || receptionPrefix === undefined ? '' : String(receptionPrefix) },
    // ブランド（テナント名＋アイコン）は作成時に渡す（公開回答ページのヘッダー表示用）。未指定なら空
    { key: 'brand_name', value: brand?.name ?? '' },
    { key: 'brand_icon_url', value: brand?.iconUrl ?? '' },
  ]
}

/** meta オブジェクト（FormMeta）を sheet の key/value 行に戻す（保存用）。枠の表示条件は `frame_if.<枠名>`、繰り返し枠の入れ子は `frame_in.<枠名>` として書く */
export function metaTabRows(meta: { title: string; description: string; status: string; deadline: string; thankyouText: string; closedText?: string; maxRepeatRows: number | null; sendMail?: boolean; mailFrom?: string; mailKind?: MailKind; inviteText?: string; correctionDays?: number | null; receptionPrefix?: number | null; frameIfs?: Record<string, string>; frameParents?: Record<string, string>; brandName?: string; brandIconUrl?: string }): string[][] {
  const rows: string[][] = [
    ['key', 'value'],
    ['title', meta.title],
    ['description', meta.description],
    ['status', meta.status],
    ['deadline', meta.deadline],
    ['thankyou_text', meta.thankyouText],
    ['closed_text', meta.closedText ?? ''],
    ['max_repeat_rows', meta.maxRepeatRows === null ? '' : String(meta.maxRepeatRows)],
    ['send_mail', meta.sendMail ? 'true' : 'false'],
    ['mail_from', (meta.mailFrom ?? '').trim()],
    ['mail_kind', meta.mailKind ?? 'invitation'],
    ['invite_text', meta.inviteText ?? ''],
    ['correction_days', meta.correctionDays === null || meta.correctionDays === undefined ? '' : String(meta.correctionDays)],
    // reception_prefix: ビルダーでは編集しない。null/未指定なら空行（parse 側は null に倒す）
    ['reception_prefix', meta.receptionPrefix === null || meta.receptionPrefix === undefined ? '' : String(meta.receptionPrefix)],
    // brand_name / brand_icon_url: サーバーがテナントからスナップショットして書く（ビルダーでは編集しない）。
    // 未指定なら空行（公開回答ページのヘッダーはブランド名が空なら出さない）
    ['brand_name', meta.brandName ?? ''],
    ['brand_icon_url', meta.brandIconUrl ?? ''],
  ]
  for (const [frame, cond] of Object.entries(meta.frameIfs ?? {})) {
    const f = frame.trim()
    const c = cond.trim()
    if (f && c) rows.push([`${FRAME_IF_PREFIX}${f}`, c])
  }
  for (const [frame, parent] of Object.entries(meta.frameParents ?? {})) {
    const f = frame.trim()
    const p = parent.trim()
    if (f && p) rows.push([`${FRAME_IN_PREFIX}${f}`, p])
  }
  return rows
}

/** 各タブの初期行（ヘッダー + 最小限の meta）。writeRows でそのまま書き込める。
 *  receptionPrefix: 受付コードの先頭桁（1–9）。フォーム作成時に渡す（未指定なら空行 = code 由来にフォールバック）
 *  brand: テナントのブランド名＋アイコン（公開回答ページのヘッダー表示用）。未指定なら空 */
export function seedTabRows(title: string, receptionPrefix?: number | null, brand?: { name: string; iconUrl: string }): Record<string, string[][]> {
  return {
    meta: [['key', 'value'], ...seedMeta(title, receptionPrefix, brand).map((m) => [m.key, m.value])],
    form: [[...FORM_HEADER]],
    options: [[...OPTIONS_HEADER]],
    submission: [submissionHeader([])],
    repeats: [repeatHeader([])],
  }
}
