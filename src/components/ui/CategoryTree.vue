<script setup lang="ts">
import { computed, ref } from 'vue'
import type { CategoryNode } from '../../stores/categoryTree'
import { categoryNodes, childrenOf } from '../../stores/categoryTree'
import BaseIcon from './BaseIcon.vue'

const props = withDefaults(
  defineProps<{
    /** filter：单选文件夹；tags：多选文件夹（素材多标签） */
    mode?: 'filter' | 'tags'
    selected?: string | null
    checked?: string[]
  }>(),
  { mode: 'filter', selected: null, checked: () => [] },
)

const emit = defineEmits<{
  (e: 'update:selected', value: string): void
  (e: 'update:checked', value: string[]): void
}>()

const expanded = ref<Set<string>>(new Set(categoryNodes.value.map((node) => node.id)))

const rows = computed(() => {
  const out: Array<{ node: CategoryNode; depth: number; hasChildren: boolean }> = []
  const walk = (parentId: string | null, depth: number) => {
    for (const node of childrenOf(parentId)) {
      const hasChildren = childrenOf(node.id).length > 0
      out.push({ node, depth, hasChildren })
      if (hasChildren && expanded.value.has(node.id)) walk(node.id, depth + 1)
    }
  }
  walk(null, 0)
  return out
})

function toggle(id: string) {
  const next = new Set(expanded.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  expanded.value = next
}

function isChecked(id: string): boolean {
  return props.checked.includes(id)
}

function isActive(id: string): boolean {
  return props.selected === id
}

function pick(id: string) {
  if (props.mode === 'filter') {
    emit('update:selected', props.selected === id ? '' : id)
    return
  }
  const next = new Set(props.checked)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  emit('update:checked', [...next])
}
</script>

<template>
  <div class="min-h-0">
    <p class="mb-2 text-micro font-medium text-neutral-500">
      {{ mode === 'filter' ? '文件夹' : '文件夹标签' }}
    </p>

    <p
      v-if="rows.length === 0"
      class="rounded-control bg-neutral-50 px-3 py-4 text-center text-micro text-neutral-500"
    >
      还没有文件夹，先在素材管理里新建。
    </p>

    <div v-else class="max-h-[320px] space-y-0.5 overflow-y-auto">
      <div
        v-for="row in rows"
        :key="row.node.id"
        class="flex items-center gap-1 rounded-control py-1.5 pr-1 transition-colors duration-fast"
        :class="[
          mode === 'filter' && isActive(row.node.id) ? 'bg-brand-50' : 'hover:bg-neutral-50',
          mode === 'tags' && isChecked(row.node.id) ? 'bg-brand-50/60' : '',
        ]"
        :style="{ paddingLeft: `${6 + row.depth * 12}px` }"
      >
        <button
          v-if="row.hasChildren"
          type="button"
          class="shrink-0 text-neutral-400 hover:text-neutral-600"
          :aria-label="expanded.has(row.node.id) ? '收起' : '展开'"
          @click="toggle(row.node.id)"
        >
          <BaseIcon :name="expanded.has(row.node.id) ? 'chevron-down' : 'chevron-right'" :size="12" />
        </button>
        <span v-else class="w-3 shrink-0" />

        <BaseIcon
          name="folder"
          :size="14"
          class="shrink-0"
          :class="
            (mode === 'filter' ? isActive(row.node.id) : isChecked(row.node.id))
              ? 'text-brand-600'
              : 'text-neutral-400'
          "
        />

        <button
          type="button"
          class="min-w-0 flex-1 truncate text-left text-caption"
          :class="
            (mode === 'filter' ? isActive(row.node.id) : isChecked(row.node.id))
              ? 'text-brand-700 font-medium'
              : 'text-neutral-700'
          "
          @click="pick(row.node.id)"
        >
          {{ row.node.name }}
        </button>

        <span
          v-if="mode === 'tags'"
          class="shrink-0 text-brand-600"
          :class="isChecked(row.node.id) ? 'opacity-100' : 'opacity-30'"
        >
          <BaseIcon :name="isChecked(row.node.id) ? 'check' : 'plus'" :size="12" />
        </span>
      </div>
    </div>
  </div>
</template>
