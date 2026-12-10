import type { Operation } from '../api/types.ts'
import { statusLabel } from './format.ts'

type FolderNode = { id: string; name: string; children?: FolderNode[] }
type StateSide = 'before' | 'after'
const FOLDER_ID = /^F_[0-9A-F]{24}$/

export function operationNumber(operation: Pick<Operation, 'operationId'>): string {
  return operation.operationId || '编号待更新'
}

export function folderPathLabels(tree: FolderNode[]): Map<string, string> {
  const paths = new Map<string, string>()
  function visit(nodes: FolderNode[], parent: string[]) {
    for (const node of nodes) {
      if (paths.has(node.id)) continue
      const path = [...parent, node.name]
      paths.set(node.id, path.join(' / '))
      visit(node.children ?? [], path)
    }
  }
  visit(tree, [])
  return paths
}

function legacyFolderIds(operation: Operation, side: StateSide): string[] | null {
  if (operation[`${side}FolderPaths`] !== undefined) return null
  const value = operation[`${side}State`]
  if (operation.action === 'FOLDER_MOVE') return FOLDER_ID.test(value) ? [value] : null
  if (operation.action !== 'ASSET_FOLDER_SET') return null
  try {
    const ids: unknown = JSON.parse(value)
    return Array.isArray(ids) && ids.every(id => typeof id === 'string' && FOLDER_ID.test(id)) ? ids : null
  } catch {
    return null
  }
}

export function needsLegacyFolderNames(operation: Operation): boolean {
  return (legacyFolderIds(operation, 'before')?.length ?? 0) + (legacyFolderIds(operation, 'after')?.length ?? 0) > 0
}

// 新日志优先使用操作时快照；旧日志只能按当前目录匹配，不能把当前名称当历史名称。
export function operationStateLines(operation: Operation, side: StateSide, paths: Map<string, string>): string[] {
  const snapshot = operation[`${side}FolderPaths`]
  if (snapshot !== undefined) return snapshot.length ? snapshot : ['未分类']
  const ids = legacyFolderIds(operation, side)
  if (ids) return ids.length ? ids.map(id => paths.get(id) || `无法匹配文件夹（${id}）`) : ['未分类']
  const value = operation[`${side}State`]
  if (operation.action === 'FOLDER_MOVE' && value === 'ROOT') return ['根目录']
  if (operation.action.startsWith('FOLDER_') || operation.action === 'ASSET_FOLDER_SET') return [value || '—']
  return [statusLabel(value) || '—']
}
