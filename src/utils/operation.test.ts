import assert from 'node:assert/strict'
import test from 'node:test'
import type { Operation } from '../api/types.ts'
import { folderPathLabels, needsLegacyFolderNames, operationNumber, operationStateLines } from './operation.ts'

const root = 'F_000000000000000000000001'
const child = 'F_000000000000000000000002'
const removed = 'F_000000000000000000000003'
const paths = folderPathLabels([{ id: root, name: '品牌素材', children: [{ id: child, name: '母亲节' }] }])
const operation = (patch: Partial<Operation> = {}): Operation => ({
  id: '96', action: 'ASSET_FOLDER_SET', beforeState: '[]', afterState: JSON.stringify([child]),
  fileLocatorSnapshot: {}, operatedAt: '2026-12-10 10:00:00', operatorId: 'A7K2M9Q4B6X',
  operatorSnapshot: '管理员', requestId: 'folder:audit', result: 'SUCCESS', storageProvider: '', targetType: 'ASSET', ...patch,
})

test('日志展示使用持久化展示编号，不把数据库主键作为回退文案', () => {
  assert.equal(operationNumber(operation({ operationId: 'OP-20261210-A7K2M9Q4B6' })), 'OP-20261210-A7K2M9Q4B6')
  assert.equal(operationNumber(operation()), '编号待更新')
  assert.equal(operationNumber(operation({ operationId: '' })), '编号待更新')
})

test('旧日志的编号数组按完整文件夹路径逐条展示，空归属显示未分类', () => {
  const entry = operation({ afterState: JSON.stringify([root, child]) })
  assert.equal(needsLegacyFolderNames(entry), true)
  assert.deepEqual(operationStateLines(entry, 'before', paths), ['未分类'])
  assert.deepEqual(operationStateLines(entry, 'after', paths), ['品牌素材', '品牌素材 / 母亲节'])
})

test('新日志优先显示当时的路径快照，文件夹改名、移动或删除不改写历史', () => {
  const entry = operation({ beforeFolderPaths: [], afterFolderPaths: ['旧品牌 / 原母亲节'] })
  assert.equal(needsLegacyFolderNames(entry), false)
  assert.deepEqual(operationStateLines(entry, 'before', paths), ['未分类'])
  assert.deepEqual(operationStateLines(entry, 'after', paths), ['旧品牌 / 原母亲节'])
  assert.deepEqual(operationStateLines(entry, 'after', new Map()), ['旧品牌 / 原母亲节'])
})

test('无法匹配的旧目录明确提示并保留编号，不丢掉其他文件夹', () => {
  const entry = operation({ afterState: JSON.stringify([child, removed]) })
  assert.deepEqual(operationStateLines(entry, 'after', paths), ['品牌素材 / 母亲节', `无法匹配文件夹（${removed}）`])
})

test('旧移动日志支持根目录和父目录路径，新移动日志优先使用快照', () => {
  const entry = operation({ action: 'FOLDER_MOVE', beforeState: 'ROOT', afterState: child })
  assert.deepEqual(operationStateLines(entry, 'before', paths), ['根目录'])
  assert.deepEqual(operationStateLines(entry, 'after', paths), ['品牌素材 / 母亲节'])
  assert.deepEqual(operationStateLines({ ...entry, afterFolderPaths: ['旧目录'] }, 'after', paths), ['旧目录'])
})

test('普通状态仍显示中文，文件夹名称不能被误当作状态码翻译', () => {
  assert.deepEqual(operationStateLines(operation({ action: 'PUBLISH', beforeState: 'DRAFT', afterState: 'PUBLISHED' }), 'after', paths), ['已上架'])
  assert.deepEqual(operationStateLines(operation({ action: 'FOLDER_RENAME', beforeState: 'PUBLISHED' }), 'before', paths), ['PUBLISHED'])
})

test('异常旧状态原样保留，避免隐藏日志信息或页面解析失败', () => {
  for (const value of ['不是JSON', '{"unexpected":true}', '[1,null]']) {
    const entry = operation({ afterState: value })
    assert.equal(needsLegacyFolderNames(entry), false)
    assert.deepEqual(operationStateLines(entry, 'after', paths), [value])
  }
})
