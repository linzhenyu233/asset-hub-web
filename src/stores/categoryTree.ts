/**
 * 自定义文件夹（v3.5.0 起数据在服务端）
 *
 * 这里只做「接口返回的树 → 扁平列表 + 树工具」的缓存，不再持久化、不再本地增删改。
 * 页面的写操作（新建/改名/移动/删除）直接调 folderApi，成功后重新拉树再 setFolderTree。
 */

import { ref } from 'vue'
import type { AssetFolder } from '../api/types'

export interface CategoryNode {
  id: string
  name: string
  parentId: string | null
  /** 直属素材数，不含子文件夹 */
  assetCount: number
}

/** 未归入任何文件夹的素材用这个虚拟目录浏览 */
export const UNCATEGORIZED_ID = '__uncategorized__'

export const categoryNodes = ref<CategoryNode[]>([])

/** 把接口返回的嵌套树摊平（保留 assetCount） */
export function setFolderTree(items: AssetFolder[]) {
  const out: CategoryNode[] = []
  const walk = (nodes: AssetFolder[]) => {
    for (const node of nodes) {
      out.push({
        id: node.id,
        name: node.name,
        parentId: node.parentId,
        assetCount: node.assetCount ?? 0,
      })
      if (node.children?.length) walk(node.children)
    }
  }
  walk(items)
  categoryNodes.value = out
}

export function nodeById(id: string): CategoryNode | undefined {
  return categoryNodes.value.find((node) => node.id === id)
}

export function childrenOf(parentId: string | null): CategoryNode[] {
  return categoryNodes.value.filter((node) => node.parentId === parentId)
}

export function nameOf(id: string): string {
  return nodeById(id)?.name ?? id
}

export function pathOf(id: string): CategoryNode[] {
  const chain: CategoryNode[] = []
  let current = nodeById(id)
  const guard = new Set<string>()
  while (current && !guard.has(current.id)) {
    chain.unshift(current)
    guard.add(current.id)
    current = current.parentId ? nodeById(current.parentId) : undefined
  }
  return chain
}
