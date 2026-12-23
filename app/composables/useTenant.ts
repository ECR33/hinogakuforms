export interface TenantInfo {
  tenant_id: string
  slug: string
  name: string
  brand_name: string
  brand_icon_url: string
}

/** 現在のテナント（middleware が membership 確認済みで設定する） */
export function useCurrentTenant() {
  return useState<TenantInfo | null>('tenant', () => null)
}
