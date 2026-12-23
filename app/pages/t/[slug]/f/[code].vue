<script setup lang="ts">
// 公開記入画面（認証不要）。/api/form から SSR で描画し、/api/submit で送信する。
// status=closed の応答には layout が載らない（案内文言のみ）ため、setup 内の layout 参照は必ず guard する。
// 訂正受付: 受付コードを入力すると（受付中・クローズ後のどちらも）/api/correction が事前入力済みの定義を返すので、
// その時点から同じ画面が「訂正モード」（同じ番号行の更新）になる。
import type { FormMeta } from '#shared/schema'
import QrDots from '~/components/QrDots.vue'

// 公開回答ページ: 会員レイアウト（default）ではなく public を使う（ログインボタンなし・テナント.brand_name ではなく
// /api/form のブランド表示）。レイアウト側が同じ /api/form を読むため二重取得にはなりにくい。
definePageMeta({ layout: 'public' })

const route = useRoute()
const slug = String(route.params.slug ?? '')
const code = String(route.params.code ?? '')

const { data, error } = await useFetch('/api/form', { query: { tenant: slug, code } })

const payload = reactive<Record<string, unknown>>({})
// 繰り返し行: 各枠に1行初期化（row.block で所属を決める）
const repeats = reactive<Record<string, unknown>[]>(
  // 締切後の応答には layout が載らないため ?. で guarded（undefined.units で SSR 500 になる）
  (data.value?.layout?.units ?? []).filter((u) => u.kind === 'repeat').map((u) => ({ block: u.title })),
)

// ---- 訂正モード（受付中・クローズ後の受付コード入力） ----
const codeInput = ref('')
const lookupBusy = ref(false)
const lookupError = ref('')
const correctionActive = ref(false)
// 訂正で取得したフォーム一式（open 応答と同じ形 + payload/repeats/existing_no）
const correctionData = ref<Record<string, unknown> | null>(null)
// 訂正として提出するときに添える受付コード（lookup で使ったもの）
const correctionCode = ref('')
// 「申込みの訂正」入力の開閉（初めて記入する人には目立たせないため既定は閉）
const correctionEntryOpen = ref(false)

/** 受付コード入力欄: 打ちながら4桁ごとにハイフンを自動挿入（3001-2345）。数字だけ打ち、ハイフン付きの貼り付けも正規化する */
function formatCodeInput(e: Event) {
  const el = e.target as HTMLInputElement
  const digits = el.value.replace(/\D/g, '').slice(0, 8)
  const v = digits.length > 4 ? `${digits.slice(0, 4)}-${digits.slice(4)}` : digits
  codeInput.value = v
  el.value = v
}

// 描画ソース: 訂正モードなら取得した一式、通常は /api/form の応答
const activeData = computed(() => (correctionActive.value && correctionData.value ? correctionData.value : data.value))

const meta = computed<FormMeta>(() => {
  const d = activeData.value as Record<string, unknown> | undefined
  return {
    title: String(d?.title ?? ''),
    description: String(d?.description ?? ''),
    status: (d?.status ?? 'draft') as FormMeta['status'],
    deadline: String(d?.deadline ?? ''),
    thankyouText: String(d?.thankyou_text ?? ''),
    closedText: '',
    maxRepeatRows: (d?.max_repeat_rows ?? null) as number | null,
    mailKind: (d?.mail_kind ?? 'invitation') as FormMeta['mailKind'],
    inviteText: String(d?.invite_text ?? ''),
    frameIfs: (d?.frame_ifs ?? {}) as Record<string, string>,
  }
})

// 締切後（closed）の応答: 案内文言だけ返ってくる（open の定義一式は載らない）
const closedText = computed(() => String((data.value as Record<string, unknown> | undefined)?.closed_text ?? ''))
const isClosed = computed(() => data.value?.status === 'closed')
// 訂正受付期間が開いているか（closed 応答の correction_open）
const correctionOpen = computed(() => Boolean((data.value as Record<string, unknown> | undefined)?.correction_open))

const busy = ref(false)
const sendError = ref('')
// 完了画面の QR: 確認メールに添付されるのと同じ payload を QrDots（ドットスタイル・SVG）で描画する。
// 生成失敗時の文言（受付コードの案内）はこのページが持つ（コンポーネントは emit('failed') するだけ）。
const qrFailed = ref(false)
const qrRef = ref<InstanceType<typeof QrDots> | null>(null)
const result = ref<{ no: number; reception_code: string; echo: Array<{ label: string; text: string }>; repeatEcho: Array<{ label: string; lines: Array<{ label: string; text: string }> }>; mail: string; qr_payload: string } | null>(null)
// 再提出判定: 完了画面で渡した番号を保持して同じ番号行を更新する
const existingNo = ref<number | null>(null)

/** 受付 QR を PNG 化してダウンロード（描画中の SVG を canvas でラスタライズ） */
async function downloadQr() {
  const png = await qrRef.value?.toPngDataUrl(480)
  if (!png) return
  const a = document.createElement('a')
  a.href = png
  a.download = `受付QR-${result.value?.reception_code ?? ''}.png`
  a.click()
}

/** 受付コードを検索して訂正モードに入る（事前入力のフォームを描き直す） */
async function lookup() {
  lookupBusy.value = true
  lookupError.value = ''
  const res = await fetch('/api/correction', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ tenant: slug, code, reception_code: codeInput.value.trim() }),
  })
  lookupBusy.value = false
  const json = await res.json()
  if (!res.ok) {
    lookupError.value = (json?.statusMessage as string | undefined) ?? '受付コードを確認できませんでした'
    return
  }
  // 事前入力: payload は項目 key → 値、repeats はブロック毎の行（無かった枠は空行）
  const got = json as Record<string, unknown>
  for (const [k, v] of Object.entries((got.payload ?? {}) as Record<string, unknown>)) payload[k] = v
  const units = ((got.layout as { units?: Array<{ kind: string; title: string }> } | undefined)?.units ?? []).filter((u) => u.kind === 'repeat')
  const byBlock = new Map<string, Record<string, unknown>[]>()
  for (const r of (got.repeats ?? []) as Record<string, unknown>[]) {
    const b = String(r.block ?? '')
    const list = byBlock.get(b) ?? []
    list.push(r)
    byBlock.set(b, list)
  }
  const rows: Record<string, unknown>[] = []
  for (const u of units) {
    const saved = byBlock.get(u.title)
    if (saved) rows.push(...saved.map((r) => ({ ...r })))
    else rows.push({ block: u.title })
  }
  repeats.splice(0, repeats.length, ...rows)
  existingNo.value = Number(got.existing_no) || null
  correctionCode.value = codeInput.value.trim()
  codeInput.value = ''
  correctionData.value = got
  correctionActive.value = true
}

async function submit() {
  busy.value = true
  sendError.value = ''
  const res = await fetch('/api/submit', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      tenant: slug,
      code,
      items: payload,
      repeats: repeats.map((r) => ({ ...r })),
      nonce: crypto.randomUUID(),
      existingNo: existingNo.value,
      // 訂正提出では受付コードの一致をサーバーが検証する（受付中・クローズ後とも）
      reception_code: correctionActive.value ? correctionCode.value : undefined,
    }),
  })
  const json = await res.json()
  busy.value = false
  if (!res.ok) {
    const issues = (json?.data?.issues as Array<{ message: string }> | undefined) ?? []
    sendError.value = issues.length ? issues.map((i) => i.message).join(' / ') : (json?.statusMessage ?? '送信失敗')
    return
  }
  result.value = json
  existingNo.value = json.no
  // 完了画面の QR: 確認メールに添付されるのと同じ payload を QrDots で描画する（DL 可・画面キャプチャ可）。
  // 受付通知（mail_kind=confirmation）では qr_payload が空 — 完了画面にもメールにも QR を出さない。
  // 生成に失敗したら payload 文字列と受付コードにフォールバック（受付はコードでも可）。
  qrFailed.value = false
}
</script>

<template>
  <div>
    <template v-if="error || !data">
      <h1 class="mb-2 text-xl font-semibold">フォームが見つかりません</h1>
      <p class="text-sm text-gray-600">この URL のフォームは存在しないか、公開されていません。</p>
    </template>

    <template v-else-if="isClosed && !correctionActive">
      <!-- 締切後: 訪問者には受付終了の案内だけ出す（API は文言だけを返す）。
           訂正受付期間内なら受付コード入力で訂正できる旨も出す -->
      <FormPageHeader :title="meta.title" :description="meta.description" :deadline="meta.deadline" />
      <p class="whitespace-pre-line rounded border border-gray-200 bg-gray-100 p-3 text-sm text-gray-700">{{ closedText }}</p>
      <div v-if="correctionOpen" class="mt-4 rounded border border-indigo-200 bg-indigo-50 p-3">
        <p class="mb-2 text-sm font-semibold">入力の訂正はこちら</p>
        <p class="mb-2 text-xs text-gray-600">申込時にお渡しした受付コード（例: 3001-2345）を入力すると、入力内容を表示して訂正できます。訂正は同じ番号の記録が更新されます。</p>
        <div class="flex flex-wrap items-center gap-2">
          <input class="field-input w-48" v-model="codeInput" placeholder="受付コード（例: 3001-2345）" inputmode="numeric" maxlength="9" @input="formatCodeInput" />
          <button class="btn" :disabled="lookupBusy || codeInput.trim().length === 0" @click="lookup">
            <span v-if="lookupBusy" class="spinner" aria-hidden="true"></span>{{ lookupBusy ? '照合中…' : '訂正する' }}
          </button>
        </div>
        <p v-if="lookupError" class="mt-2 text-sm text-red-600">{{ lookupError }}</p>
      </div>
    </template>

    <template v-else>
      <FormPageHeader :title="meta.title" :description="meta.description" :deadline="meta.deadline">
        <template #right>
          <!-- 受付中: 申込みの訂正入り口（締切行の右側の控えめなボタン。押すと下の入力欄が出る） -->
          <button v-if="!isClosed && !correctionActive && !result && !correctionEntryOpen" class="text-xs text-gray-500 underline hover:text-gray-700" @click="correctionEntryOpen = true">申込みの訂正</button>
        </template>
      </FormPageHeader>
      <div v-if="!isClosed && !correctionActive && !result && correctionEntryOpen" class="mb-3 rounded border border-indigo-200 bg-indigo-50 p-3">
        <!-- 見出し行の右側に×（閉じる）。開いたまま回答しても良いのか不安がらないようにできる -->
        <div class="mb-2 flex items-center gap-2">
          <p class="text-sm font-semibold">申込みの訂正</p>
          <button class="ml-auto text-gray-500 hover:text-gray-700" aria-label="閉じる" title="閉じる" @click="correctionEntryOpen = false">×</button>
        </div>
        <p class="mb-2 text-xs text-gray-600">申込時にお渡しした受付コード（例: 3001-2345）を入力すると、入力内容を表示して訂正できます。訂正は同じ番号の記録が更新されます。</p>
        <div class="flex flex-wrap items-center gap-2">
          <input class="field-input w-48" v-model="codeInput" placeholder="受付コード（例: 3001-2345）" inputmode="numeric" maxlength="9" @input="formatCodeInput" />
          <button class="btn" :disabled="lookupBusy || codeInput.trim().length === 0" @click="lookup">
            <span v-if="lookupBusy" class="spinner" aria-hidden="true"></span>{{ lookupBusy ? '照合中…' : '訂正する' }}
          </button>
        </div>
        <p v-if="lookupError" class="mt-2 text-sm text-red-600">{{ lookupError }}</p>
      </div>
      <p v-if="correctionActive" class="mb-3 rounded border border-amber-200 bg-amber-50 p-2 text-xs text-amber-800">
        訂正モード: 受付コード {{ correctionCode }} の入力内容を読み込んでいます。訂正して送信すると、同じ番号の記録が更新されます。
      </p>

      <FormRenderer :layout="(activeData as Record<string, unknown>)?.layout" :options="((activeData as Record<string, unknown>)?.options ?? []) as never" :meta="meta" :payload="payload" :repeats="repeats" />

      <div class="mt-5 border-t border-gray-200 pt-4">
        <!-- 送信中はボタン内にスピナー＋「送信中…」（無効化だけでなく処理中だと分かるように） -->
        <button class="btn-primary" :disabled="busy" @click="submit">
          <span v-if="busy" class="spinner" aria-hidden="true"></span>{{ busy ? '送信中…' : correctionActive ? '訂正を提出（同じ番号で更新）' : existingNo ? '再提出（同じ番号で更新）' : '送信' }}
        </button>
        <p v-if="sendError" class="mt-2 text-sm text-red-600">{{ sendError }}</p>
      </div>

      <div v-if="result" class="mt-4 rounded border border-indigo-200 bg-indigo-50 p-3">
        <p class="mb-1 font-semibold">受付コード {{ result.reception_code }}</p>
        <p class="mb-2 text-xs text-gray-600">確認メール: <template v-if="result.mail === '不要'">送信しません（フォーム設定）</template><template v-else-if="result.mail === '済'">送信しました{{ result.qr_payload ? '（QR 画像付き）' : '' }}</template><template v-else-if="result.mail === '失敗'">送信に失敗しました。恐れ入りますが運営者にお問い合わせください</template><template v-else>送信されていません</template></p>
        <ul class="mb-2 text-sm">
          <li v-for="l in result.echo" :key="l.label">{{ l.label }}: {{ l.text }}</li>
          <li v-for="(r, i) in result.repeatEcho" :key="i">{{ r.label }}: {{ r.lines.map((l) => `${l.label}: ${l.text}`).join(' / ') }}</li>
        </ul>
        <!-- 受付 QR: 確認メール添付と同一の payload を QrDots（ドットスタイル）で描画（ダウンロード可 / 画面キャプチャ可） -->
        <div v-if="result.qr_payload && !qrFailed" class="mb-2 flex flex-wrap items-center gap-3">
          <QrDots ref="qrRef" :value="result.qr_payload" :size="160" @failed="qrFailed = true" />
          <div class="text-xs text-gray-600">
            <p class="mb-1">当日はこの QR（または受付コード {{ result.reception_code }}）を受付にご提示ください。確認メールにも同じ QR が添付されます。</p>
            <button class="btn" @click="downloadQr">QR 画像をダウンロード</button>
          </div>
        </div>
        <p v-else-if="qrFailed" class="mb-2 text-xs text-gray-500">QR 画像を表示できませんでした。受付コード {{ result.reception_code }} をご提示ください（payload: <code>{{ result.qr_payload }}</code>）</p>
        <p class="mt-2 whitespace-pre-line text-sm text-gray-700">{{ meta.thankyouText }}</p>
      </div>
    </template>
  </div>
</template>