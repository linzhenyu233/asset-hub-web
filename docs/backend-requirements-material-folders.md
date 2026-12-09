# 素材库「自定义文件夹」改造 —— 后端需求

> **状态：后端已于 2026-12-08（OpenAPI 3.5.0）实现**，路径迁移到 `/api/dssczt/...`，前端已按实际契约接入。本文保留作为需求背景与语义说明，具体字段以 `docs/openapi.json` 为准。
>
> 前端已完成交互改造（素材管理 / 素材总览 / 上传弹窗 / 任务发布），但分类树、素材归属等数据目前存在浏览器 localStorage。要实际投入使用，需要后端提供下列接口与持久化。
>
> 本文只描述需求与契约，不含实现方案。前端对应代码：`src/stores/categoryTree.ts`、`src/api/index.ts`、`src/api/types.ts`。

---

## 1. 背景与目标

当前后端的分类是固定四类（`IMAGE` / `VIDEO` / `COMPANY` / `CAMPAIGN`），前端已改成「钉盘式自定义文件夹」：

- 运营自己建多级文件夹，文件夹名即分类
- 素材按文件夹组织，一个素材可以放进多个文件夹（多标签）
- 素材管理按文件夹逐层浏览；另有一个「素材总览」平铺看全部素材
- 上传必须先进入某个文件夹，素材归入该文件夹
- 发布任务的活动包自动落到「任务素材 / <任务标题>」下

**后端需要新增的是「文件夹树 + 素材归属关系」这一层**，原有 `category_code` 保留不动（继续用于类型校验、统计口径、活动包流程），两者并存。

---

## 2. 数据模型建议

### 2.1 文件夹表 `asset_folder`

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | string | 对外编号，建议与现有公开 ID 风格一致 |
| `parent_id` | string \| null | 父文件夹；null 表示根目录 |
| `name` | string | 文件夹名，1–40 字符 |
| `sort_order` | int | 同级排序（可选） |
| `created_by` | string | 创建者 userId |
| `created_at` / `updated_at` | datetime | 北京时间 |
| `deleted_at` | datetime \| null | 软删 |

约束建议：

- 同一父级下名称唯一（前端删除任务文件夹时按名称加序号，依赖这个语义）
- 层级深度 ≤ 5 层（前端暂未限制，建议后端兜底）
- 不预置业务文件夹；仅需保证「任务素材」总目录由发布任务逻辑自动创建

### 2.2 素材-文件夹关系 `asset_folder_item`（多对多）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `asset_id` | string | 素材编号 |
| `folder_id` | string | 文件夹编号 |
| `created_at` | datetime | |

- 唯一索引 `(asset_id, folder_id)`
- **一个素材可属于 0 个、1 个或多个文件夹**
- 0 个 = 「未分类」，前端有单独入口列出，不能丢失

### 2.3 任务关联（可选）

任务发布时创建的文件夹建议记录在任务上（`task.folder_id`），便于「按任务查素材」和排查。

---

## 3. 接口清单

前缀沿用 `/api/admin`。权限与现有后台接口一致（超级管理员 + 已启用的管理子账号）。

### P0（必须，否则功能不可用）

#### 3.1 获取文件夹树

```
GET /api/admin/asset-folders
```

响应：

```json
{
  "items": [
    { "id": "F_xxx", "parentId": null, "name": "任务素材", "assetCount": 12, "children": [] }
  ]
}
```

- 一次性返回整棵树（预计几百个节点）
- `assetCount` 可选：该文件夹直属素材数（不含子文件夹），用于列表页展示「N 个素材」
- 员工端是否可见由权限决定，本期可只对后台开放

#### 3.2 新建文件夹

```
POST /api/admin/asset-folders
{ "parentId": "F_xxx 或 null", "name": "2026 情人节" }
→ 201 { "id": "F_yyy", "parentId": "F_xxx", "name": "2026 情人节" }
```

#### 3.3 重命名

```
PUT /api/admin/asset-folders/{id}
{ "name": "情人节活动" }
→ 200 { "id": "F_yyy", "name": "情人节活动" }
```

#### 3.4 删除

```
DELETE /api/admin/asset-folders/{id}
→ 204
```

删除语义（与前端一致）：

- 子文件夹**上移到被删节点的父级**，不递归删除
- 素材**只移除与该文件夹的关联**，素材本身不删除
- 需要写审计（见 3.9）

#### 3.5 素材列表支持按文件夹筛选

```
GET /api/admin/assets
    ?folderId=F_xxx          // 指定文件夹（只含直属素材，不展开子文件夹）
    &keyword=&assetType=&status=&page=1&pageSize=15
```

- `folderId` 省略 = 全部素材（素材总览页）
- `folderId=__uncategorized__` = 未归入任何文件夹的素材（虚拟值，前端约定）
- 响应 `AdminAsset` 增加：

```json
{ "folderIds": ["F_xxx", "F_yyy"] }
```

前端用它显示「分类」列（素材所在文件夹）。

#### 3.6 设置素材所属文件夹（多标签）

```
PUT /api/admin/assets/{id}/folders
{ "folderIds": ["F_xxx", "F_yyy"] }   // 全量覆盖，空数组 = 移出所有文件夹
→ 200 { "assetId": "...", "folderIds": ["F_xxx", "F_yyy"] }
```

前端「标签」弹窗保存时按全量覆盖调用。

#### 3.7 上传时指定文件夹

上传会话创建接口增加可选字段：

```
POST /api/admin/upload-sessions
{ "purpose": "MATERIAL", "assetType": "IMAGE", "categoryCode": "IMAGE",
  "fileSize": 123, "filename": "a.jpg", "mimeType": "image/jpeg",
  "requestId": "...", "folderId": "F_xxx" }
```

或由创建素材接口 `POST /api/admin/assets` 接收 `folderId`。二选一即可，前端会跟着改。

约束：**上传必须带 folderId**（前端已隐藏根目录上传入口），不带时返回 400，避免素材直接落到「未分类」。

#### 3.8 发布任务自动建文件夹

`POST /api/admin/tasks` 内部完成（前端不再本地建）：

1. 找到或创建根级「任务素材」文件夹
2. 在其下按任务标题建子文件夹；标题重名时依次加 `(2)`、`(3)`
3. 把该任务的活动包素材关联到子文件夹
4. 响应 `Task` 增加 `folderId`

建议在同一个事务内完成，避免建了文件夹但任务失败。

#### 3.9 审计

操作日志 `action` 增加：

| action | 说明 |
| --- | --- |
| `FOLDER_CREATE` | 新建文件夹 |
| `FOLDER_RENAME` | 重命名文件夹 |
| `FOLDER_DELETE` | 删除文件夹（`beforeState` 记录文件夹名） |
| `ASSET_FOLDER_SET` | 修改素材所属文件夹（记录前后 folderIds） |

`targetType` 沿用 `ASSET`，文件夹操作可新增 `ASSET_FOLDER`。

### P1（建议，提升体验）

#### 3.10 移动文件夹

```
PUT /api/admin/asset-folders/{id}/move
{ "parentId": "F_zzz" }
```

前端目前没做拖拽，但后端先有接口便于后续加。

#### 3.11 未分类数量

根目录需要显示「未分类 N 个素材」。可用 3.5 的 `__uncategorized__` + `pageSize=1` 取 `total`；如果希望减少请求，可加：

```
GET /api/admin/asset-folders/summary
→ { "uncategorizedCount": 27, "totalCount": 340 }
```

#### 3.12 任务显式下架

前端目前用 `PUT /api/admin/tasks/{id}/deadline` 把截止时间设为当前时间，间接实现「下架」。建议后端提供显式状态：

```
POST /api/admin/tasks/{id}/offline
POST /api/admin/tasks/{id}/online
```

`Task` 增加 `status`（如 `ACTIVE` / `OFFLINE`），下架后员工端不可见、不可领取。

需要明确一条规则：**已领取的员工能否继续下载已上架素材**。当前后端按截止时间判断，已领取仍可下载；如果要彻底阻断，下架逻辑需同时校验。

### P2（可选）

#### 3.13 删除任务

```
DELETE /api/admin/tasks/{id}   // 软删，保留领取与审计记录
```

需明确：任务关联的素材是否一起删除（建议仅解除关联，不删素材）。

#### 3.14 员工端按文件夹浏览

小程序如需「按文件夹找素材」，需要员工端可读的文件夹树接口（只读、隐藏无权限素材）。

---

## 4. 兼容与迁移

- 现有素材一律视为「未分类」，**不自动迁移**，运营需要时手动归入文件夹
- `category_code` 保留，继续用于类型校验、上传类型限制、活动包流程，不受影响
- 现有固定四类不再作为前端目录展示，前端根目录只显示运营自建的文件夹 + 自动创建的「任务素材」
- 前端 localStorage 里已有演示数据，后端接口上线后前端会改为直接读接口，本地数据不迁移

---

## 5. 需要后端确认的问题

1. 文件夹 `id` 是否用现有公开 ID 风格（如 `F_` 前缀），还是内部主键？
2. 同一父级下文件夹名是否强制唯一？前端任务文件夹的 `(2)` 后缀依赖这一点。
3. 上传必须带 `folderId` 是否可接受（历史客户端/旧接口调用如何兼容）？
4. 下架任务后，已领取员工的下载权限如何处理？
5. 删除任务时关联素材如何处理？
6. 文件夹数量上限（建议单环境 ≤ 5000）与层级上限（建议 5 层）。

---

## 6. 前端现状对照（便于联调）

| 行为 | 前端当前实现 | 上线后应改为 |
| --- | --- | --- |
| 文件夹树 | `src/stores/categoryTree.ts`，localStorage | `GET /admin/asset-folders` |
| 新建/改名/删除 | 本地即时生效 | 3.2 / 3.3 / 3.4 |
| 素材归属 | 本地 `assetTags` 映射 | 3.5 返回 `folderIds`、3.6 保存 |
| 列表按文件夹筛选 | 预览模式由 mock 过滤；真实模式只过滤当前页 | 3.5 的 `folderId` 参数 |
| 上传目标文件夹 | 本地记录 | 3.7 或创建素材时传 `folderId` |
| 任务素材目录 | 前端建「任务素材/<标题>」 | 3.8 后端建 |
| 未分类 | 虚拟目录 `__uncategorized__` | 3.5 同名参数 |
| 任务下架 | `deadline` 设为当前时间 | 3.12（可先维持现状） |
