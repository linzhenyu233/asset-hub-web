export const ASSET_TYPE_LABEL: Record<string, string> = {
  IMAGE: '图片',
  VIDEO: '视频',
  ARCHIVE: '压缩包',
}

export const CATEGORY_LABEL: Record<string, string> = {
  IMAGE: '图片素材',
  VIDEO: '视频素材',
  COMPANY: '公司素材',
  CAMPAIGN: '活动素材',
}

/** 与后端 OperationAction 枚举一一对应（UPLOAD/PUBLISH/OFFLINE/DELETE/TASK_PUBLISH/ACCOUNT_CREATE/ACCOUNT_STATUS） */
export const ACTION_LABEL: Record<string, string> = {
  UPLOAD: '上传',
  PUBLISH: '上架',
  OFFLINE: '下架',
  DELETE: '删除素材',
  TASK_PUBLISH: '发布任务',
  TASK_DEADLINE: '修改截止时间',
  ACCOUNT_CREATE: '新建子账号',
  ACCOUNT_STATUS: '启停子账号',
  ACCOUNT_PASSWORD_RESET: '重置员工密码',
  FOLDER_CREATE: '新建文件夹',
  FOLDER_RENAME: '重命名文件夹',
  FOLDER_MOVE: '移动文件夹',
  FOLDER_DELETE: '删除文件夹',
  ASSET_FOLDER_SET: '修改素材所属文件夹',
}

/**
 * 状态码 → 中文口径（素材 / 任务 / 上传会话 / 账号共用一套）：
 * 徽章展示与操作日志的「操作前 / 操作后」都从这里取，避免两处各写一份。
 */
export const STATUS_LABEL: Record<string, string> = {
  DRAFT: '草稿',
  PUBLISHED: '已上架',
  OFFLINE: '已下架',
  DELETING: '删除中',
  DELETED: '已删除',
  CLAIMABLE: '待领取',
  CLAIMED: '已领取',
  FAILED: '失败',
  SUCCESS: '成功',
  COMMITTED: '已完成',
  FILE_READY: '文件就绪',
  INIT: '待上传',
  UPLOADING: '上传中',
  ACTIVE: '已启用',
  DISABLED: '已停用',
}

/** 认不出的状态原样返回（例如后端新增了枚举），不要吞掉信息 */
export function statusLabel(value: string): string {
  return STATUS_LABEL[value] ?? value
}

export function assetTypeLabel(value: string): string {
  return ASSET_TYPE_LABEL[value] ?? value
}

export function categoryLabel(value: string, dict?: Record<string, string>): string {
  return dict?.[value] ?? CATEGORY_LABEL[value] ?? value
}

export function actionLabel(value: string): string {
  return ACTION_LABEL[value] ?? value
}

/**
 * 操作日志的对象类型（后端枚举 ASSET / TASK / UPLOAD_SESSION / ADMIN_ACCOUNT / EMPLOYEE_ACCOUNT）。
 * UPLOAD_SESSION 是「一次上传过程」，对使用者来说就是素材文件，统一显示为素材。
 */
export const TARGET_TYPE_LABEL: Record<string, string> = {
  ASSET: '素材',
  UPLOAD_SESSION: '素材',
  TASK: '任务素材',
  ASSET_FOLDER: '文件夹',
  ADMIN_ACCOUNT: '子账号',
  EMPLOYEE_ACCOUNT: '员工账号',
}

export function targetTypeLabel(value: string): string {
  return TARGET_TYPE_LABEL[value] ?? value
}

/**
 * datetime-local 的 `YYYY-MM-DDTHH:mm` 转后端要的北京时间 `YYYY-MM-DD HH:mm:ss`。
 * 已经是后端格式或空值时原样返回。
 */
export function toApiDateTime(value: string): string {
  if (!value) return ''
  const normalized = value.replace('T', ' ')
  return normalized.length === 16 ? `${normalized}:00` : normalized
}

/** 后端时间字符串转 datetime-local 需要的值 */
export function toInputDateTime(value: string | null | undefined): string {
  if (!value) return ''
  return value.replace(' ', 'T').slice(0, 16)
}

/**
 * 当前北京时间字符串（`YYYY-MM-DD HH:mm:ss`）。
 * offsetSeconds 为负数表示往前推，用于「下架任务 = 把截止时间设成刚才」。
 */
export function nowApiDateTime(offsetSeconds = 0): string {
  const date = new Date(Date.now() + offsetSeconds * 1000)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

export function formatBytes(bytes?: number | null): string {
  if (bytes === undefined || bytes === null || Number.isNaN(bytes)) return '—'
  if (bytes === 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const exponent = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1)
  const value = bytes / 1024 ** exponent
  const digits = value >= 100 || exponent === 0 ? 0 : value >= 10 ? 1 : 2
  return `${value.toFixed(digits)} ${units[exponent]}`
}

/** 后端业务时间为北京时间字符串，原样展示即可，仅做空值兜底。 */
export function formatDateTime(value?: string | null): string {
  if (!value) return '—'
  return value.replace('T', ' ').replace(/\.\d+Z?$/, '').replace(/Z$/, '')
}

/**
 * 日期筛选的结束时间：后端 `to` 是开区间（`< to`），传当天 23:59:59 会漏掉最后一秒，
 * 所以统一传「次日 00:00:00」。入参为 `YYYY-MM-DD`。
 */
export function nextDayStart(date: string): string {
  const [year, month, day] = date.split('-').map(Number)
  // 认不出的日期返回空串：调用方会跳过该参数，比把畸形值发给后端（400 无提示）好
  if (!year || !month || !day) return ''
  const next = new Date(Date.UTC(year, month - 1, day + 1))
  const y = next.getUTCFullYear()
  const m = String(next.getUTCMonth() + 1).padStart(2, '0')
  const d = String(next.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${d} 00:00:00`
}

export function formatPhone(value?: string | null): string {
  if (!value) return '—'
  const digits = value.replace(/\D/g, '').replace(/^86/, '')
  if (digits.length === 11) return `${digits.slice(0, 3)} ${digits.slice(3, 7)} ${digits.slice(7)}`
  return value
}

export function shortId(value?: string | null): string {
  if (!value) return '—'
  return `#${value}`
}
