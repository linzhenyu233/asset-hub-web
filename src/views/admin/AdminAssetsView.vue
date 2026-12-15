<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { adminAssetApi, folderApi, logApi } from '../../api'
import { ApiError } from '../../api/client'
import type { AdminAsset, BatchDeleteFailure, BatchDeleteResult } from '../../api/types'
import { useBatchPreviews } from '../../composables/useBatchPreviews'
import { useToast } from '../../composables/useToast'
import { canPublish, THUMB_AUTO_MAX_BYTES } from '../../utils/asset'
import { assetTypeLabel, formatBytes, formatDateTime } from '../../utils/format'
import CategoryTree from '../../components/ui/CategoryTree.vue'
import UploadDialog from '../../components/ui/UploadDialog.vue'
import PageHeader from '../../components/ui/PageHeader.vue'
import BaseIcon from '../../components/ui/BaseIcon.vue'
import BaseModal from '../../components/ui/BaseModal.vue'
import CopyButton from '../../components/ui/CopyButton.vue'
import EmptyState from '../../components/ui/EmptyState.vue'
import PaginationBar from '../../components/ui/PaginationBar.vue'
import SelectionCheckbox from '../../components/ui/SelectionCheckbox.vue'
import StatusBadge from '../../components/ui/StatusBadge.vue'
import type { CategoryNode } from '../../stores/categoryTree'
import {
  UNCATEGORIZED_ID,
  categoryNodes,
  childrenOf,
  nameOf,
  nodeById,
  pathOf,
  setFolderTree,
} from '../../stores/categoryTree'

const router = useRouter()
const route = useRoute()
const { success, error: toastError } = useToast()

/** 素材总览：不分文件夹，平铺展示全部素材（同一个组件，靠路由区分） */
const allMode = computed(() => route.path === '/portal/assets/all')

const items = ref<AdminAsset[]>([])
const total = ref(0)
/** 从详情页返回时按 URL 还原页码，避免回到第 1 页 */
const page = ref(Math.max(1, Number(route.query.page) || 1))
const pageSize = ref(15)
const loading = ref(true)
const errorMessage = ref('')
const actionId = ref('')

const filters = reactive({
  /** 从详情页返回时按 URL 参数还原筛选条件 */
  keyword: String(route.query.keyword ?? ''),
  /** 当前所在文件夹；空字符串表示根目录 */
  folderId: String(route.query.folder ?? ''),
  assetType: String(route.query.assetType ?? ''),
  status: String(route.query.status ?? ''),
})

/** 列表页当前路径（含文件夹、筛选与页码），详情页用它作为返回目标 */
function currentListPath(): string {
  const base = allMode.value ? '/portal/assets/all' : '/portal/assets'
  const query = new URLSearchParams()
  if (filters.folderId) query.set('folder', filters.folderId)
  if (filters.keyword.trim()) query.set('keyword', filters.keyword.trim())
  if (filters.assetType) query.set('assetType', filters.assetType)
  if (filters.status) query.set('status', filters.status)
  if (page.value > 1) query.set('page', String(page.value))
  const search = query.toString()
  return search ? `${base}?${search}` : base
}

function openDetail(assetId: string) {
  router.push({ path: `/portal/assets/${assetId}`, query: { back: currentListPath() } })
}

const {
  thumbs,
  failures,
  frames,
  load: loadThumbs,
  loadOne: loadThumbOne,
  reset: resetThumbs,
  markBroken,
  kindOf,
  revealFrame,
  markLoaded,
  isLoaded,
  showPlaceholder,
} = useBatchPreviews()

/** 视频和超大图改为鼠标悬停时单独申请缩略图，其余图片照常自动加载（逐张淡入，不阻塞页面） */
function needsDeferredThumb(asset: AdminAsset): boolean {
  return asset.assetType === 'VIDEO' || asset.fileSize > THUMB_AUTO_MAX_BYTES
}

function ensureThumb(asset: AdminAsset) {
  if (thumbs.value[asset.assetId] || !needsDeferredThumb(asset)) return
  void loadThumbOne(asset)
}

const hasFilter = computed(
  () =>
    Boolean(filters.keyword) ||
    Boolean(filters.assetType) ||
    Boolean(filters.status) ||
    (allMode.value && Boolean(filters.folderId)),
)

/** 总览页的文件夹下拉：扁平列出全部文件夹，用层级缩进表示上下级 */
const folderOptions = computed(() =>
  categoryNodes.value.map((node) => ({
    id: node.id,
    // 用全角空格缩进，下拉里能看出层级
    label: `${'\u3000'.repeat(pathOf(node.id).length - 1)}${node.name}`,
  })),
)

/** 下拉值：空字符串=全部 → 转成接口参数；UNCATEGORIZED 直接透传虚拟值 */
function onFolderSelect(value: string) {
  filters.folderId = value
  window.clearTimeout(filterTimer)
  restart()
}

/** 当前页有没有素材行；纯文件夹目录就没必要显示大小/状态两列 */
const showAssetColumns = computed(() => items.value.length > 0)

/* ---------------- 文件夹浏览 ---------------- */
const isUncategorized = computed(() => !allMode.value && filters.folderId === UNCATEGORIZED_ID)
const uncategorizedTotal = ref(0)

const breadcrumbs = computed(() => {
  if (allMode.value) return []
  if (isUncategorized.value) return [{ id: UNCATEGORIZED_ID, name: '未分类', parentId: null } as CategoryNode]
  return filters.folderId ? pathOf(filters.folderId) : []
})

const childFolders = computed(() =>
  allMode.value || isUncategorized.value ? [] : childrenOf(filters.folderId || null),
)

/** 只有真实文件夹能上传 / 新建子文件夹；总览页和未分类视图都不行 */
const canManageHere = computed(
  () => !allMode.value && Boolean(filters.folderId) && !isUncategorized.value,
)

function openFolder(id: string) {
  filters.folderId = id
  window.clearTimeout(filterTimer)
  restart()
}

function goRoot() {
  filters.folderId = ''
  window.clearTimeout(filterTimer)
  restart()
}

function subCountOf(id: string): number {
  return childrenOf(id).length
}

/** 含子文件夹的素材总数：后端 assetCount 只算直属，这里递归加总 */
function assetCountDeep(id: string): number {
  const node = nodeById(id)
  if (!node) return 0
  return childrenOf(id).reduce((sum, child) => sum + assetCountDeep(child.id), node.assetCount)
}

/* ---------------- 文件夹数据（服务端） ---------------- */
const folderSubmitting = ref(false)

/** 文件夹最近操作时间：一次拉最新一页文件夹审计，按 folderId 取最新一条 */
const folderTouchedAt = ref<Record<string, string>>({})

async function loadFolderTouchedAt() {
  try {
    const res = await logApi.operations({ targetType: 'ASSET_FOLDER', pageSize: 100 })
    const map: Record<string, string> = {}
    for (const log of res.items) {
      if (!log.targetId) continue
      if (!map[log.targetId]) map[log.targetId] = log.operatedAt
    }
    folderTouchedAt.value = map
  } catch {
    // 日志读不到就显示「—」，不影响文件夹浏览
  }
}

async function loadFolders() {
  try {
    const res = await folderApi.tree()
    setFolderTree(res.items)
    // 文件夹变动后时间会变，顺带刷新
    await loadFolderTouchedAt()
  } catch {
    // 树加载失败不阻断素材列表，页面会显示空文件夹
  }
}

async function loadSummary() {
  try {
    const res = await folderApi.summary()
    uncategorizedTotal.value = res.uncategorizedCount
  } catch {
    uncategorizedTotal.value = 0
  }
}

/* 新建 / 改名 / 删除文件夹 */
const folderDialog = reactive({
  open: false,
  mode: 'create' as 'create' | 'rename',
  parentId: null as string | null,
  targetId: '',
  name: '',
})

const folderDelete = reactive({ open: false, node: null as CategoryNode | null, error: '' })

function openCreateFolder() {
  folderDialog.mode = 'create'
  folderDialog.parentId = filters.folderId || null
  folderDialog.targetId = ''
  folderDialog.name = ''
  folderDialog.open = true
}

function openRenameFolder(node: CategoryNode) {
  folderDialog.mode = 'rename'
  folderDialog.parentId = node.parentId
  folderDialog.targetId = node.id
  folderDialog.name = node.name
  folderDialog.open = true
}

async function submitFolderDialog() {
  const name = folderDialog.name.trim()
  if (!name || folderSubmitting.value) return
  folderSubmitting.value = true
  try {
    if (folderDialog.mode === 'create') {
      await folderApi.create({ parentId: folderDialog.parentId, name })
      success('文件夹已创建')
    } else {
      await folderApi.rename(folderDialog.targetId, name)
      success('文件夹已改名')
    }
    folderDialog.open = false
    await loadFolders()
  } catch (error) {
    toastError(error instanceof Error ? error.message : '操作失败，请重试')
  } finally {
    folderSubmitting.value = false
  }
}

function openDeleteFolder(node: CategoryNode) {
  folderDelete.node = node
  folderDelete.error = ''
  folderDelete.open = true
}

function closeDeleteFolder() {
  if (!folderSubmitting.value) folderDelete.open = false
}

async function confirmDeleteFolder() {
  const node = folderDelete.node
  if (!node || folderSubmitting.value) return
  folderSubmitting.value = true
  folderDelete.error = ''
  try {
    const insideDeletedFolder = isSelfOrDescendant(node.id, filters.folderId)
    await folderApi.remove(node.id)
    success('文件夹及全部内容已删除')
    folderDelete.open = false
    if (insideDeletedFolder) filters.folderId = node.parentId ?? ''
    await loadFolders()
    await loadSummary()
    restart()
  } catch (error) {
    folderDelete.error = `${error instanceof Error ? error.message : '删除未完成'}。已完成的删除不会恢复，可重试删除此文件夹以继续清理。`
    await Promise.all([loadFolders(), loadSummary(), load()])
  } finally {
    folderSubmitting.value = false
  }
}

/* ---------------- 拖拽移动文件夹 ---------------- */
const dragId = ref('')
/** 当前悬停的可放置目标：文件夹编号，根目录用 '__root__' */
const dragOverKey = ref('')
const movingFolder = ref(false)

/** target 是否在 source 的子树里（含自身） */
function isSelfOrDescendant(sourceId: string, targetId: string): boolean {
  if (sourceId === targetId) return true
  let node = nodeById(targetId)
  const guard = new Set<string>()
  while (node) {
    if (guard.has(node.id)) break
    guard.add(node.id)
    if (node.parentId === sourceId) return true
    node = node.parentId ? nodeById(node.parentId) : undefined
  }
  return false
}

function canDropOn(targetId: string | null): boolean {
  if (!dragId.value) return false
  if (targetId === null) return true
  return !isSelfOrDescendant(dragId.value, targetId)
}

function onDragStart(folder: CategoryNode) {
  if (movingFolder.value) return
  dragId.value = folder.id
}

function onDragEnd() {
  dragId.value = ''
  dragOverKey.value = ''
}

function onDragOver(targetId: string | null, key: string) {
  if (!canDropOn(targetId)) return
  dragOverKey.value = key
}

/** 在行内子元素之间移动会连续触发 dragleave，延迟清空避免高亮闪烁 */
let dragLeaveTimer = 0
function onDragLeave() {
  window.clearTimeout(dragLeaveTimer)
  dragLeaveTimer = window.setTimeout(() => {
    dragOverKey.value = ''
  }, 80)
}

async function dropTo(targetId: string | null) {
  const source = dragId.value
  if (!source || movingFolder.value || !canDropOn(targetId)) {
    dragId.value = ''
    dragOverKey.value = ''
    return
  }
  dragId.value = ''
  dragOverKey.value = ''
  if (nodeById(source)?.parentId === targetId) return
  movingFolder.value = true
  try {
    await folderApi.move(source, targetId)
    success('文件夹已移动')
    await loadFolders()
    await loadSummary()
    restart()
  } catch (error) {
    toastError(error instanceof Error ? error.message : '移动失败，请重试')
  } finally {
    movingFolder.value = false
  }
}

/** 当前页每行素材所属文件夹名 */
const tagsByAsset = computed(() => {
  const map = new Map<string, string[]>()
  for (const item of items.value) map.set(item.assetId, (item.folderIds ?? []).map(nameOf))
  return map
})

/* ---------------- 上传弹窗 ---------------- */
const uploadState = reactive({ open: false })

function openUpload() {
  uploadState.open = true
}

function onUploaded() {
  uploadState.open = false
  void loadFolders()
  void loadSummary()
  load()
}

/* ---------------- 素材文件夹归属 ---------------- */
const tagState = reactive({
  open: false,
  asset: null as AdminAsset | null,
  ids: [] as string[],
})

function openTags(asset: AdminAsset) {
  tagState.asset = asset
  tagState.ids = [...(asset.folderIds ?? [])]
  tagState.open = true
}

async function saveTags() {
  if (!tagState.asset) return
  try {
    await adminAssetApi.setFolders(tagState.asset.assetId, tagState.ids)
    tagState.open = false
    success('文件夹归属已更新')
    await loadFolders()
    await loadSummary()
    await load()
  } catch (error) {
    toastError(error instanceof Error ? error.message : '保存失败，请重试')
  }
}

const confirmState = reactive({
  open: false,
  asset: null as AdminAsset | null,
  action: 'publish' as 'publish' | 'offline',
  submitting: false,
})

/* ---------------- 删除 ---------------- */

const selectedIds = ref<string[]>([])
const allSelected = computed(
  () => items.value.length > 0 && selectedIds.value.length === items.value.length,
)

function toggleAll(checked: boolean) {
  selectedIds.value = checked ? items.value.map((item) => item.assetId) : []
}

function toggleOne(id: string, checked: boolean) {
  const next = new Set(selectedIds.value)
  if (checked) next.add(id)
  else next.delete(id)
  selectedIds.value = [...next]
}

const del = reactive({
  open: false,
  ids: [] as string[],
  submitting: false,
  result: null as BatchDeleteResult | null,
})

const deleteFailed = computed<BatchDeleteFailure[]>(() => {
  if (!del.result) return []
  return del.result.items.filter((item): item is BatchDeleteFailure => 'error' in item)
})

function openDelete(ids: string[]) {
  if (ids.length === 0) return
  del.ids = [...ids]
  del.result = null
  del.submitting = false
  del.open = true
}

async function submitDelete() {
  if (del.submitting || del.ids.length === 0) return
  del.submitting = true
  try {
    const res = await adminAssetApi.batchDelete(del.ids)
    del.result = res
    if (res.successCount > 0) success(`已删除 ${res.successCount} 个素材`)
    if (res.failedCount > 0) {
      // 保留失败项用于按 ID 重试，先刷新列表去掉已删除项
      del.ids = res.items.filter((item) => 'error' in item).map((item) => item.assetId)
      if (res.successCount > 0) selectedIds.value = []
      await load()
      return
    }
    del.open = false
    selectedIds.value = []
    await load()
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      toastError('素材已不存在，列表将刷新')
      del.open = false
      await load()
    } else {
      toastError(error instanceof Error ? error.message : '删除失败，请重试')
    }
  } finally {
    del.submitting = false
  }
}

/* ---------------- 批量上架 / 下架（后端只有单条接口，前端并发调用） ---------------- */

const BATCH_CONCURRENCY = 4

const batch = reactive({
  open: false,
  action: 'publish' as 'publish' | 'offline',
  ids: [] as string[],
  submitting: false,
  done: 0,
  finished: false,
  failures: [] as { assetId: string; message: string }[],
})

const selectedAssets = computed(() =>
  items.value.filter((item) => selectedIds.value.includes(item.assetId)),
)
/** 批量上架只作用于未上架且可独立上架的素材，批量下架只作用于已上架 */
const publishableIds = computed(() =>
  selectedAssets.value.filter((item) => canPublish(item)).map((item) => item.assetId),
)
const offlineableIds = computed(() =>
  selectedAssets.value.filter((item) => item.status === 'PUBLISHED').map((item) => item.assetId),
)
/** 批量上架不可用时的说明：区分「都已上架」与「活动包需走任务发布」 */
const emptyPublishHint = computed(() => {
  const blockedArchive = selectedAssets.value.some(
    (item) =>
      item.status !== 'PUBLISHED' &&
      item.assetType === 'ARCHIVE' &&
      item.categoryCode === 'CAMPAIGN' &&
      !item.taskId,
  )
  if (blockedArchive) return '未关联任务的活动包需通过任务发布流程上架'
  return '所选素材均已上架'
})

function openBatch(action: 'publish' | 'offline') {
  const ids = action === 'publish' ? publishableIds.value : offlineableIds.value
  if (ids.length === 0 || batch.submitting) return
  batch.action = action
  batch.ids = [...ids]
  batch.done = 0
  batch.finished = false
  batch.failures = []
  batch.open = true
}

function batchMessage(error: unknown, id: string): string {
  if (error instanceof ApiError) {
    if (error.status === 404) return `#${id} 素材已不存在`
    return error.message
  }
  return error instanceof Error ? error.message : '操作失败'
}

async function runBatch() {
  if (batch.submitting || batch.ids.length === 0) return
  batch.submitting = true
  batch.done = 0
  batch.failures = []
  batch.finished = false

  const queue = [...batch.ids]
  const total = queue.length
  const workers = Array.from({ length: Math.min(BATCH_CONCURRENCY, total) }, async () => {
    while (queue.length > 0) {
      const id = queue.shift()
      if (!id) break
      try {
        if (batch.action === 'publish') await adminAssetApi.publish(id)
        else await adminAssetApi.offline(id)
      } catch (error) {
        batch.failures.push({ assetId: id, message: batchMessage(error, id) })
      } finally {
        batch.done += 1
      }
    }
  })
  await Promise.all(workers)

  batch.submitting = false
  batch.finished = true

  const okCount = total - batch.failures.length
  const verb = batch.action === 'publish' ? '上架' : '下架'
  if (okCount > 0) {
    success(`已${verb} ${okCount} 个素材`)
    // 列表状态需要更新；失败项保留在弹窗里供重试
    await load()
  }
  if (batch.failures.length > 0) {
    toastError(`${batch.failures.length} 个素材${verb}失败，可在弹窗中重试`)
    return
  }
  batch.open = false
  selectedIds.value = []
}

function retryBatchFailures() {
  if (batch.submitting) return
  batch.ids = batch.failures.map((item) => item.assetId)
  runBatch()
}

/** 处理中不允许关闭弹窗，避免用户误以为已中断 */
function closeBatch() {
  if (batch.submitting) return
  batch.open = false
  if (batch.finished && batch.failures.length === 0) {
    selectedIds.value = []
    load()
  }
}

let filterTimer: number | undefined
let loadSeq = 0

/** 筛选一变就回第 1 页重查：已在第 1 页才直接查，否则交给 page 的 watcher，避免同一组参数发两次 */
function restart() {
  if (page.value === 1) load()
  else page.value = 1
}

// 一个 watcher 覆盖全部筛选：关键词逐字输入需要防抖，下拉选择跟着同一条路走，380ms 无感
// 关键词 / 类型 / 状态变了才防抖重查；文件夹切换立刻加载
watch(
  () => [filters.keyword, filters.assetType, filters.status],
  () => {
    window.clearTimeout(filterTimer)
    filterTimer = window.setTimeout(restart, 380)
  },
)

watch(page, () => load())

// 在「素材管理 / 素材总览」之间切换时清空筛选并重查
watch(allMode, () => {
  filters.keyword = ''
  filters.assetType = ''
  filters.status = ''
  filters.folderId = ''
  void loadSummary()
  if (page.value === 1) load()
  else page.value = 1
})

async function load() {
  const current = ++loadSeq
  loading.value = true
  errorMessage.value = ''
  selectedIds.value = []
  // 根目录只列文件夹，未分类数量由 summary 接口提供
  if (!allMode.value && !filters.folderId) {
    items.value = []
    total.value = 0
    resetThumbs()
    loading.value = false
    return
  }
  try {
    const res = await adminAssetApi.list({
      page: page.value,
      pageSize: pageSize.value,
      keyword: filters.keyword.trim() || undefined,
      // 由后端按文件夹筛选并分页
      folderId: filters.folderId || undefined,
      assetType: filters.assetType || undefined,
      status: filters.status || undefined,
    })
    if (current !== loadSeq) return
    items.value = res.items
    total.value = res.total
    // v2.11.0 的预览接口直接返回 240px 缩略图，几 KB 一张，整页可以放心自动加载
    loadThumbs(res.items)
  } catch (error) {
    if (current !== loadSeq) return
    items.value = []
    total.value = 0
    resetThumbs()
    errorMessage.value = error instanceof Error ? error.message : '素材加载失败'
  } finally {
    if (current === loadSeq) loading.value = false
  }
}

function openConfirm(asset: AdminAsset, action: 'publish' | 'offline') {
  confirmState.asset = asset
  confirmState.action = action
  confirmState.open = true
}

async function submitConfirm() {
  if (!confirmState.asset || confirmState.submitting) return
  confirmState.submitting = true
  actionId.value = confirmState.asset.assetId
  try {
    const id = confirmState.asset.assetId
    if (confirmState.action === 'publish') {
      await adminAssetApi.publish(id)
      success('素材已上架')
    } else {
      await adminAssetApi.offline(id)
      success('素材已下架')
    }
    confirmState.open = false
    await load()
  } catch (error) {
    toastError(error instanceof Error ? error.message : '操作失败，请重试')
  } finally {
    confirmState.submitting = false
    actionId.value = ''
  }
}

/** 清空筛选（保留当前所在文件夹）：上面的 watcher 会回第 1 页并重查 */
function resetFilters() {
  filters.keyword = ''
  filters.assetType = ''
  filters.status = ''
  // 总览页还会按文件夹筛选，清空时一并复位
  if (allMode.value) filters.folderId = ''
}

onMounted(async () => {
  await Promise.all([loadFolders(), loadSummary()])
  load()
})
</script>

<template>
  <div class="animate-fade-up">
    <PageHeader
      :title="allMode ? '素材总览' : '素材管理'"
      :subtitle="
        allMode
          ? '平铺查看全部素材，不受文件夹限制；上架、下架与删除仍可在这里操作'
          : '管理全部状态的素材：上架、下架与查看存储定位'
      "
    >
      <template #actions>
        <button type="button" class="btn btn-secondary btn-sm" :disabled="loading" @click="load">
          <BaseIcon name="refresh" :size="16" />
          刷新
        </button>
        <button v-if="canManageHere" type="button" class="btn btn-primary btn-sm" @click="openUpload">
          <BaseIcon name="plus" :size="16" />
          上传素材
        </button>
      </template>
    </PageHeader>

    <!-- 文件夹浏览：面包屑 + 工具条 + 当前目录筛选 -->
    <div class="card mb-4">
      <div class="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-100 px-4 py-3">
        <nav class="flex min-w-0 items-center gap-1.5 text-caption" aria-label="文件夹路径">
          <button
            v-if="!allMode"
            type="button"
            class="shrink-0 rounded px-1.5 py-0.5 text-neutral-500 hover:text-brand-600"
            :class="[
              !filters.folderId ? 'font-medium text-neutral-900' : '',
              dragOverKey === 'root' ? 'bg-brand-50 text-brand-700' : '',
            ]"
            @click="goRoot"
            @dragover.prevent="onDragOver(null, 'root')"
            @dragleave="onDragLeave"
            @drop.prevent="dropTo(null)"
          >
            全部
          </button>
          <span v-else class="font-medium text-neutral-900">全部素材</span>
          <template v-for="node in breadcrumbs" :key="node.id">
            <BaseIcon name="chevron-right" :size="12" class="shrink-0 text-neutral-300" />
            <button
              type="button"
              class="truncate rounded px-1.5 py-0.5 hover:text-brand-600"
              :class="[
                node.id === filters.folderId ? 'font-medium text-neutral-900' : 'text-neutral-500',
                dragOverKey === node.id ? 'bg-brand-50 text-brand-700' : '',
              ]"
              @click="openFolder(node.id)"
              @dragover.prevent="onDragOver(node.id, node.id)"
              @dragleave="onDragLeave"
              @drop.prevent="dropTo(node.id)"
            >
              {{ node.name }}
            </button>
          </template>
        </nav>

        <div class="flex items-center gap-2">
          <button
            v-if="!isUncategorized && !allMode"
            type="button"
            class="btn btn-secondary btn-sm"
            @click="openCreateFolder"
          >
            <BaseIcon name="folder" :size="14" />
            新建文件夹
          </button>
          <button
            v-if="canManageHere"
            type="button"
            class="btn btn-primary btn-sm"
            @click="openUpload"
          >
            <BaseIcon name="upload" :size="14" />
            上传
          </button>
        </div>
      </div>

      <div v-if="allMode || filters.folderId" class="flex flex-wrap items-center gap-2 border-t border-neutral-100 px-4 py-3">
        <div class="relative min-w-[200px] max-w-[320px] flex-1">
          <BaseIcon name="search" :size="16" class="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
          <input
            v-model="filters.keyword"
            class="input pl-9"
            type="search"
            :placeholder="allMode ? '搜索全部素材' : '搜索当前文件夹'"
          />
        </div>

        <select v-model="filters.assetType" class="select w-auto min-w-[110px]">
          <option value="">全部类型</option>
          <option value="IMAGE">图片</option>
          <option value="VIDEO">视频</option>
          <option value="ARCHIVE">压缩包</option>
        </select>

        <select
          v-if="allMode"
          class="select w-auto min-w-[140px] max-w-[220px]"
          :value="filters.folderId"
          @change="onFolderSelect(($event.target as HTMLSelectElement).value)"
        >
          <option value="">全部文件夹</option>
          <option v-for="folder in folderOptions" :key="folder.id" :value="folder.id">
            {{ folder.label }}
          </option>
          <option v-if="uncategorizedTotal > 0" :value="UNCATEGORIZED_ID">未分类</option>
        </select>

        <select v-model="filters.status" class="select w-auto min-w-[110px]">
          <option value="">全部状态</option>
          <option value="DRAFT">草稿</option>
          <option value="PUBLISHED">已上架</option>
          <option value="OFFLINE">已下架</option>
        </select>

        <button v-if="hasFilter" type="button" class="btn btn-secondary btn-sm" @click="resetFilters">
          清空筛选
        </button>
        <span v-if="hasFilter" class="text-caption text-neutral-500">共匹配 {{ total }} 条</span>
      </div>
    </div>

    <!-- 骨架：只在没有可展示内容时出现，刷新时保留原表格，避免整块闪烁 -->
    <div v-if="loading && items.length === 0 && childFolders.length === 0" class="card p-4 space-y-3">
      <div v-for="index in 6" :key="index" class="flex items-center gap-4">
        <div class="skeleton h-10 w-10 rounded-control" />
        <div class="skeleton h-3 flex-1" />
        <div class="skeleton h-3 w-24" />
        <div class="skeleton h-3 w-16" />
      </div>
    </div>

    <!-- 错误 -->
    <div v-else-if="errorMessage" class="card">
      <EmptyState icon="alert" title="素材加载失败" :description="errorMessage">
        <template #action>
          <button type="button" class="btn btn-primary" @click="load">重新加载</button>
        </template>
      </EmptyState>
    </div>

    <!-- 空 -->
    <div v-else-if="items.length === 0 && childFolders.length === 0" class="card">
      <EmptyState
        icon="folder"
        :title="allMode ? '还没有素材' : isUncategorized ? '没有未分类素材' : filters.folderId ? '这个文件夹还是空的' : '还没有文件夹'"
        :description="
          hasFilter
            ? '没有符合筛选条件的素材，试试清空筛选。'
            : allMode
              ? '上传素材需要先建文件夹，去素材管理里建好后上传。'
              : filters.folderId
                ? '这个文件夹里还没有素材，可以把已有素材移进来，或上传新素材。'
                : '新建文件夹来分类整理素材，再点进文件夹上传。'
        "
      >
        <template #action>
          <div class="flex items-center gap-2">
            <button v-if="hasFilter" type="button" class="btn btn-secondary" @click="resetFilters">
              清空筛选
            </button>
            <button
              v-else-if="allMode"
              type="button"
              class="btn btn-primary"
              @click="router.push('/portal/assets')"
            >
              去素材管理
            </button>
            <button
              v-else-if="canManageHere"
              type="button"
              class="btn btn-primary"
              @click="openUpload"
            >
              上传素材
            </button>
            <button
              v-else-if="!isUncategorized"
              type="button"
              class="btn btn-secondary"
              @click="openCreateFolder"
            >
              新建文件夹
            </button>
          </div>
        </template>
      </EmptyState>
    </div>

    <!-- 表格 -->
    <template v-else>
      <!-- 批量操作栏 -->
      <div
        v-if="selectedIds.length > 0"
        class="card px-4 py-3 mb-3 flex flex-wrap items-center justify-between gap-3"
      >
        <p class="text-caption text-neutral-600">
          已选择 <span class="font-medium text-neutral-900">{{ selectedIds.length }}</span> 个素材
          <span v-if="selectedAssets.length > 0" class="text-neutral-400">
            · 可上架 {{ publishableIds.length }} 个、可下架 {{ offlineableIds.length }} 个
          </span>
        </p>
        <div class="flex flex-wrap items-center gap-2">
          <button type="button" class="btn btn-secondary btn-sm" @click="selectedIds = []">取消选择</button>
          <button
            type="button"
            class="btn btn-primary btn-sm"
            :disabled="publishableIds.length === 0 || batch.submitting"
            :title="publishableIds.length === 0 ? emptyPublishHint : `上架 ${publishableIds.length} 个素材`"
            @click="openBatch('publish')"
          >
            <BaseIcon name="upload" :size="14" />
            批量上架{{ publishableIds.length > 0 ? ` (${publishableIds.length})` : '' }}
          </button>
          <button
            type="button"
            class="btn btn-secondary btn-sm"
            :disabled="offlineableIds.length === 0 || batch.submitting"
            :title="offlineableIds.length === 0 ? '所选素材均未上架' : `下架 ${offlineableIds.length} 个素材`"
            @click="openBatch('offline')"
          >
            <BaseIcon name="archive" :size="14" />
            批量下架{{ offlineableIds.length > 0 ? ` (${offlineableIds.length})` : '' }}
          </button>
          <button type="button" class="btn btn-danger btn-sm" @click="openDelete(selectedIds)">
            <BaseIcon name="archive" :size="14" />
            批量删除
          </button>
        </div>
      </div>

      <p v-if="childFolders.length > 0" class="mb-2 text-micro text-neutral-400">
        按住文件夹拖到其他文件夹、面包屑或「全部」可移动
      </p>

      <div
        class="table-wrap group/table transition-opacity duration-base ease-standard"
        :class="loading ? 'opacity-60' : 'opacity-100'"
      >
        <table class="data-table">
          <thead>
            <tr>
              <th class="w-10">
                <div
                  class="flex items-center justify-center transition-opacity duration-fast"
                  :class="
                    selectedIds.length > 0
                      ? 'opacity-100'
                      : 'opacity-0 group-hover/table:opacity-100 focus-within:opacity-100'
                  "
                >
                  <SelectionCheckbox
                    :checked="allSelected"
                    label="全选本页素材"
                    @change="toggleAll"
                  />
                </div>
              </th>
              <th>素材名称</th>
              <th>分类</th>
              <th>类型</th>
              <th v-if="showAssetColumns">大小</th>
              <th v-if="showAssetColumns">状态</th>
              <th>上架 / 操作时间</th>
              <th class="w-44">操作</th>
            </tr>
          </thead>
          <tbody>
            <!-- 没有归入任何文件夹的存量素材（有才显示） -->
            <tr
              v-if="!allMode && !filters.folderId && uncategorizedTotal > 0"
              class="group cursor-pointer hover:bg-neutral-25"
              @click="openFolder(UNCATEGORIZED_ID)"
            >
              <td />
              <td>
                <div class="flex min-w-0 items-center gap-3">
                  <div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-control bg-neutral-100 text-neutral-500">
                    <BaseIcon name="folder" :size="20" />
                  </div>
                  <div class="min-w-0">
                    <p class="block max-w-[300px] truncate text-body font-medium text-neutral-900 group-hover:text-brand-600">
                      未分类素材
                    </p>
                    <p class="text-micro text-neutral-400">
                      {{ uncategorizedTotal }} 个素材 · 还没有放进文件夹
                    </p>
                  </div>
                </div>
              </td>
              <td class="text-caption text-neutral-300">—</td>
              <td class="text-caption">文件夹</td>
              <td v-if="showAssetColumns" />
              <td v-if="showAssetColumns" />
              <td />
              <td>
                <div class="flex items-center gap-1" @click.stop>
                  <button type="button" class="btn-row" @click="openFolder(UNCATEGORIZED_ID)">打开</button>
                </div>
              </td>
            </tr>

            <!-- 当前目录下的子文件夹 -->
            <tr
              v-for="folder in childFolders"
              :key="folder.id"
              class="group cursor-pointer"
              :class="[
                dragId === folder.id ? 'opacity-50' : 'hover:bg-neutral-25',
                dragOverKey === folder.id ? 'bg-brand-50 ring-2 ring-inset ring-brand-300' : '',
              ]"
              draggable="true"
              title="按住拖到其他文件夹、面包屑或「全部」可移动"
              @click="openFolder(folder.id)"
              @dragstart="onDragStart(folder)"
              @dragend="onDragEnd"
              @dragover.prevent="onDragOver(folder.id, folder.id)"
              @dragleave="onDragLeave"
              @drop.prevent="dropTo(folder.id)"
            >
              <td />
              <td>
                <div class="flex min-w-0 items-center gap-3">
                  <div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-control bg-brand-50 text-brand-500">
                    <BaseIcon name="folder" :size="20" />
                  </div>
                  <div class="min-w-0">
                    <p class="block max-w-[300px] truncate text-body font-medium text-neutral-900 group-hover:text-brand-600">
                      {{ folder.name }}
                    </p>
                    <p class="text-micro text-neutral-400">
                      {{ assetCountDeep(folder.id) }} 个素材 · {{ subCountOf(folder.id) }} 个子文件夹
                    </p>
                  </div>
                </div>
              </td>
              <td class="text-caption text-neutral-500">
                {{ folder.parentId ? nameOf(folder.parentId) : '根目录' }}
              </td>
              <td class="text-caption">文件夹</td>
              <td v-if="showAssetColumns" />
              <td v-if="showAssetColumns" />
              <td class="text-caption whitespace-nowrap">
                {{ folderTouchedAt[folder.id] ? formatDateTime(folderTouchedAt[folder.id]) : '—' }}
              </td>
              <td>
                <div class="flex items-center gap-1" @click.stop>
                  <button type="button" class="btn-row" @click="openFolder(folder.id)">打开</button>
                  <button type="button" class="btn-row" @click="openRenameFolder(folder)">改名</button>
                  <button type="button" class="btn-row is-danger" @click="openDeleteFolder(folder)">
                    删除
                  </button>
                </div>
              </td>
            </tr>

            <tr
              v-for="asset in items"
              :key="asset.assetId"
              class="group"
              :class="{ 'is-selected': selectedIds.includes(asset.assetId) }"
              @mouseenter="ensureThumb(asset)"
            >
              <td>
                <div
                  class="flex items-center justify-center transition-opacity duration-fast"
                  :class="
                    selectedIds.length > 0 || selectedIds.includes(asset.assetId)
                      ? 'opacity-100'
                      : 'opacity-0 group-hover:opacity-100 focus-within:opacity-100'
                  "
                >
                  <SelectionCheckbox
                    :checked="selectedIds.includes(asset.assetId)"
                    :label="`选择素材 ${asset.name}`"
                    @change="(checked) => toggleOne(asset.assetId, checked)"
                  />
                </div>
              </td>
              <td>
                <div class="flex items-center gap-3 min-w-0">
                  <div
                    class="relative w-10 h-10 shrink-0 rounded-control overflow-hidden flex items-center justify-center text-white/90"
                    :class="asset.assetType === 'IMAGE' ? 'bg-thumb-rose' : 'bg-thumb-gold'"
                  >
                    <BaseIcon
                      v-if="showPlaceholder(asset.assetId, kindOf(asset))"
                      :name="asset.assetType === 'IMAGE' ? 'image' : asset.assetType === 'VIDEO' ? 'video' : 'folder'"
                      :size="18"
                    />
                    <img
                      v-if="thumbs[asset.assetId] && kindOf(asset) === 'IMAGE'"
                      :src="thumbs[asset.assetId]"
                      :alt="asset.name"
                      class="absolute inset-0 w-full h-full object-cover bg-white"
                      :class="isLoaded(asset.assetId) ? 'animate-fade-in' : 'opacity-0'"
                      loading="lazy"
                      decoding="async"
                      fetchpriority="low"
                      @load="markLoaded(asset.assetId)"
                      @error="markBroken(asset.assetId)"
                    />
                    <video
                      v-else-if="thumbs[asset.assetId] && kindOf(asset) === 'VIDEO'"
                      :src="thumbs[asset.assetId]"
                      class="absolute inset-0 w-full h-full object-cover bg-neutral-900 transition-opacity duration-200"
                      :class="frames[asset.assetId] ? 'opacity-100' : 'opacity-0'"
                      muted
                      playsinline
                      preload="metadata"
                      @loadeddata="revealFrame(asset.assetId, $event)"
                      @error="markBroken(asset.assetId)"
                    />
                    <span
                      v-if="kindOf(asset) === 'VIDEO' && frames[asset.assetId]"
                      class="absolute inset-0 flex items-center justify-center pointer-events-none"
                    >
                      <span class="w-5 h-5 rounded-pill bg-neutral-900/60 flex items-center justify-center">
                        <BaseIcon name="video" :size="11" class="text-white" />
                      </span>
                    </span>
                    <span
                      v-if="!thumbs[asset.assetId] && failures[asset.assetId]"
                      class="absolute bottom-0 inset-x-0 bg-neutral-900/60 text-[9px] leading-[12px] text-white text-center"
                      :title="failures[asset.assetId]"
                    >
                      缺图
                    </span>
                  </div>
                  <div class="min-w-0">
                    <p class="text-body font-medium text-neutral-900 truncate max-w-[260px] 2xl:max-w-[360px] 3xl:max-w-[460px]">{{ asset.name }}</p>
                    <p class="flex items-center gap-1 text-micro text-neutral-400">
                      <span class="truncate max-w-[240px] 2xl:max-w-[340px] 3xl:max-w-[440px]">
                        #{{ asset.assetId }} · {{ asset.originalFilename }}
                      </span>
                      <CopyButton :value="asset.assetId" label="素材编号" />
                    </p>
                  </div>
                </div>
              </td>
              <td class="text-caption">
                <div
                  class="flex flex-wrap items-center gap-1 max-w-[180px] cursor-pointer"
                  title="点击编辑素材标签"
                  @click="openTags(asset)"
                >
                  <span
                    v-for="tag in (tagsByAsset.get(asset.assetId) ?? []).slice(0, 2)"
                    :key="tag"
                    class="badge badge-neutral"
                  >
                    {{ tag }}
                  </span>
                  <span
                    v-if="(tagsByAsset.get(asset.assetId) ?? []).length > 2"
                    class="badge badge-neutral"
                    :title="(tagsByAsset.get(asset.assetId) ?? []).join('、')"
                  >
                    +{{ (tagsByAsset.get(asset.assetId) ?? []).length - 2 }}
                  </span>
                  <span v-if="(tagsByAsset.get(asset.assetId) ?? []).length === 0" class="text-neutral-400">
                    未分类
                  </span>
                </div>
              </td>
              <td class="text-caption">{{ assetTypeLabel(asset.assetType) }}</td>
              <td v-if="showAssetColumns" class="text-caption whitespace-nowrap">{{ formatBytes(asset.fileSize) }}</td>
              <td v-if="showAssetColumns"><StatusBadge :status="asset.status" /></td>
              <td class="text-caption whitespace-nowrap">{{ formatDateTime(asset.publishedAt) }}</td>
              <td>
                <div class="flex items-center gap-1">
                  <button
                    type="button"
                    class="btn-row"
                    @click="openDetail(asset.assetId)"
                  >
                    详情
                  </button>
                  <button
                    v-if="asset.status !== 'PUBLISHED'"
                    type="button"
                    class="btn-row is-primary"
                    :disabled="actionId === asset.assetId || !canPublish(asset)"
                    :title="canPublish(asset) ? '上架该素材' : '活动包需通过任务发布流程上架'"
                    @click="openConfirm(asset, 'publish')"
                  >
                    上架
                  </button>
                  <button
                    v-else
                    type="button"
                    class="btn-row"
                    :disabled="actionId === asset.assetId"
                    @click="openConfirm(asset, 'offline')"
                  >
                    下架
                  </button>
                  <button
                    type="button"
                    class="btn-row is-danger"
                    :disabled="actionId === asset.assetId"
                    @click="openDelete([asset.assetId])"
                  >
                    删除
                  </button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <PaginationBar
        v-if="total > 0"
        :page="page"
        :page-size="pageSize"
        :total="total"
        @update:page="(value) => (page = value)"
      />
    </template>

    <!-- 上/下架确认 -->
    <BaseModal
      :open="confirmState.open"
      :title="confirmState.action === 'publish' ? '上架素材' : '下架素材'"
      :description="
        confirmState.action === 'publish'
          ? '上架后小程序里就能看到并下载该素材。'
          : '下架后员工将无法继续下载，已产生的下载记录不会回滚。'
      "
      :width="440"
      @close="confirmState.open = false"
    >
      <div v-if="confirmState.asset" class="rounded-card bg-neutral-50 border border-neutral-100 px-4 py-3">
        <p class="text-body font-medium text-neutral-900 truncate">{{ confirmState.asset.name }}</p>
        <p class="mt-1 text-micro text-neutral-500">
          #{{ confirmState.asset.assetId }} · {{ formatBytes(confirmState.asset.fileSize) }}
        </p>
      </div>

      <template #footer>
        <button type="button" class="btn btn-secondary btn-sm" :disabled="confirmState.submitting" @click="confirmState.open = false">
          取消
        </button>
        <button
          type="button"
          class="btn btn-sm"
          :class="confirmState.action === 'publish' ? 'btn-primary' : 'btn-danger'"
          :disabled="confirmState.submitting"
          @click="submitConfirm"
        >
          {{ confirmState.submitting ? '处理中…' : confirmState.action === 'publish' ? '确认上架' : '确认下架' }}
        </button>
      </template>
    </BaseModal>

    <!-- 批量上/下架 -->
    <BaseModal
      :open="batch.open"
      :title="`批量${batch.action === 'publish' ? '上架' : '下架'} ${batch.ids.length} 个素材`"
      :description="
        batch.action === 'publish'
          ? '上架后小程序里就能看到并下载这些素材。'
          : '下架后员工将无法继续下载，已产生的下载记录不会回滚。'
      "
      :width="480"
      @close="closeBatch"
    >
      <!-- 进度 -->
      <div class="space-y-3">
        <div class="flex items-center justify-between">
          <p class="text-caption text-neutral-600">
            {{ batch.finished ? '处理完成' : batch.submitting ? '正在处理…' : '待处理' }}
          </p>
          <p class="text-caption text-neutral-500">
            {{ batch.done }} / {{ batch.ids.length }}
          </p>
        </div>
        <div class="h-1.5 w-full rounded-pill bg-neutral-100 overflow-hidden">
          <div
            class="h-full rounded-pill bg-brand-500 transition-all duration-200"
            :style="{ width: `${batch.ids.length ? Math.round((batch.done / batch.ids.length) * 100) : 0}%` }"
          />
        </div>

        <p v-if="batch.finished && batch.failures.length === 0" class="text-caption text-feedback-success">
          全部素材已{{ batch.action === 'publish' ? '上架' : '下架' }}。
        </p>

        <ul
          v-if="batch.failures.length > 0"
          class="max-h-56 overflow-y-auto rounded-card border border-neutral-100 divide-y divide-neutral-100"
        >
          <li v-for="item in batch.failures" :key="item.assetId" class="px-3 py-2">
            <p class="text-caption text-neutral-900">#{{ item.assetId }}</p>
            <p class="mt-0.5 text-micro text-feedback-danger">{{ item.message }}</p>
          </li>
        </ul>
      </div>

      <template #footer>
        <button
          type="button"
          class="btn btn-secondary btn-sm"
          :disabled="batch.submitting"
          @click="batch.open = false"
        >
          {{ batch.finished ? '关闭' : '取消' }}
        </button>
        <button
          v-if="!batch.finished || batch.failures.length > 0"
          type="button"
          class="btn btn-sm"
          :class="batch.action === 'publish' ? 'btn-primary' : 'btn-danger'"
          :disabled="batch.submitting || (!batch.finished && batch.done > 0)"
          @click="batch.finished ? retryBatchFailures() : runBatch()"
        >
          {{
            batch.submitting
              ? '处理中…'
              : batch.finished
                ? '重试失败项'
                : `确认${batch.action === 'publish' ? '上架' : '下架'}`
          }}
        </button>
      </template>
    </BaseModal>

    <!-- 删除确认 -->
    <BaseModal
      :open="del.open"
      :title="del.ids.length > 1 ? `批量删除 ${del.ids.length} 个素材` : '删除素材'"
      description="删除会移除素材及其 OSS 文件，且不可恢复；上传、下载与审计历史会保留。已关联任务的素材无法删除，请改用下架。"
      :width="480"
      @close="del.open = false"
    >
      <div v-if="del.ids.length > 0 && !del.result" class="flex flex-wrap gap-2">
        <span v-for="id in del.ids.slice(0, 12)" :key="id" class="badge badge-neutral">#{{ id }}</span>
        <span v-if="del.ids.length > 12" class="badge badge-neutral">等 {{ del.ids.length }} 个</span>
      </div>

      <!-- 逐项结果：HTTP 200 也要检查失败项 -->
      <div v-if="del.result" class="space-y-3">
        <div class="flex items-center gap-2">
          <span class="badge badge-success">成功 {{ del.result.successCount }}</span>
          <span v-if="del.result.failedCount > 0" class="badge badge-danger">
            失败 {{ del.result.failedCount }}
          </span>
        </div>

        <ul v-if="deleteFailed.length > 0" class="max-h-56 overflow-y-auto rounded-card border border-neutral-100 divide-y divide-neutral-100">
          <li v-for="item in deleteFailed" :key="item.assetId" class="px-3 py-2">
            <p class="text-caption text-neutral-900">#{{ item.assetId }}</p>
            <p class="mt-0.5 text-micro text-feedback-danger">{{ item.error.message }}</p>
            <p class="mt-0.5 text-micro text-neutral-400 font-mono">{{ item.error.code }}</p>
          </li>
        </ul>
        <p v-else class="text-caption text-neutral-500">全部素材已删除。</p>
      </div>

      <template #footer>
        <button type="button" class="btn btn-secondary btn-sm" :disabled="del.submitting" @click="del.open = false">
          {{ del.result ? '关闭' : '取消' }}
        </button>
        <button
          v-if="!del.result || deleteFailed.length > 0"
          type="button"
          class="btn btn-danger btn-sm"
          :disabled="del.submitting || del.ids.length === 0"
          @click="submitDelete"
        >
          {{ del.submitting ? '删除中…' : del.result ? '重试失败项' : '确认删除' }}
        </button>
      </template>
    </BaseModal>

    <!-- 上传素材（弹窗） -->
    <UploadDialog
      :open="uploadState.open"
      :folder-id="filters.folderId"
      @close="uploadState.open = false"
      @uploaded="onUploaded"
    />

    <!-- 新建 / 重命名文件夹 -->
    <BaseModal
      :open="folderDialog.open"
      :title="folderDialog.mode === 'create' ? '新建文件夹' : '重命名文件夹'"
      :description="
        folderDialog.mode === 'create'
          ? `将在「${folderDialog.parentId ? nameOf(folderDialog.parentId) : '全部'}」下创建`
          : '改名只影响展示，不会移动里面的素材。'
      "
      :width="420"
      @close="folderDialog.open = false"
    >
      <label class="label" for="folder-name">名称</label>
      <input
        id="folder-name"
        v-model="folderDialog.name"
        class="input"
        type="text"
        maxlength="40"
        placeholder="例如：2026 情人节"
        @keyup.enter="submitFolderDialog"
      />
      <template #footer>
        <button type="button" class="btn btn-secondary btn-sm" :disabled="folderSubmitting" @click="folderDialog.open = false">
          取消
        </button>
        <button
          type="button"
          class="btn btn-primary btn-sm"
          :disabled="!folderDialog.name.trim() || folderSubmitting"
          @click="submitFolderDialog"
        >
          {{ folderSubmitting ? '处理中…' : '确定' }}
        </button>
      </template>
    </BaseModal>

    <!-- 删除文件夹 -->
    <BaseModal :open="folderDelete.open" title="删除文件夹" :width="460" :closable="!folderSubmitting" @close="closeDeleteFolder">
      <p class="text-caption text-neutral-600">删除「{{ folderDelete.node?.name }}」后：</p>
      <ul class="mt-2 space-y-1 text-caption text-neutral-500">
        <li>· 该文件夹及全部子文件夹会一起删除</li>
        <li>· 内部图片、视频、素材包及包内文件会一起删除</li>
        <li>· 关联任务会一起删除，停止分发</li>
        <li>· 共用素材在其他文件夹中也会消失，此操作无法撤销</li>
      </ul>
      <p v-if="folderDelete.error" role="alert" class="mt-3 text-caption text-red-600">{{ folderDelete.error }}</p>
      <template #footer>
        <button type="button" class="btn btn-secondary btn-sm" :disabled="folderSubmitting" @click="folderDelete.open = false">
          取消
        </button>
        <button type="button" class="btn btn-danger btn-sm" :disabled="folderSubmitting" @click="confirmDeleteFolder">
          {{ folderSubmitting ? '删除中…' : folderDelete.error ? '重试删除' : '删除文件夹及全部内容' }}
        </button>
      </template>
    </BaseModal>

    <!-- 编辑素材文件夹归属 -->
    <BaseModal
      :open="tagState.open"
      title="编辑所属文件夹"
      description="一个素材可以同时放进多个文件夹；全部取消勾选则回到「未分类」。"
      :width="460"
      @close="tagState.open = false"
    >
      <div v-if="tagState.asset" class="mb-3 rounded-card bg-neutral-50 border border-neutral-100 px-3.5 py-2.5">
        <p class="text-caption font-medium text-neutral-900 truncate">{{ tagState.asset.name }}</p>
        <p class="mt-0.5 text-micro text-neutral-500">#{{ tagState.asset.assetId }}</p>
      </div>

      <CategoryTree
        mode="tags"
        :checked="tagState.ids"
        editable
        @update:checked="(value) => (tagState.ids = value)"
      />

      <template #footer>
        <button type="button" class="btn btn-secondary btn-sm" @click="tagState.open = false">取消</button>
        <button type="button" class="btn btn-primary btn-sm" @click="saveTags">保存标签</button>
      </template>
    </BaseModal>
  </div>
</template>
