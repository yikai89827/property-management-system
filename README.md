# 物业管理系统（Property Management System）

三端一体的物业管理系统：**业主端**（扫码缴费 → 电子收据）、**项目端/管理端**（信息录入、缴费办理、统计查询）、**公司管理端**（权限管理、全项目统计），支持**多项目/多物业公司两级扩展**。

## 技术栈

| 层 | 技术 |
|---|---|
| 前端（管理端） | Vue 3 + TypeScript + Element Plus + Pinia + Vue Router + Vite |
| 前端（业主端 H5） | Vue 3 + TypeScript + Vant 4 + Vite |
| 后端 | Node.js + NestJS 10 + TypeORM |
| 数据库 | SQLite（better-sqlite3，WAL 模式） |
| 工程 | pnpm monorepo（`apps/server`、`apps/admin-web`、`apps/owner-h5`、`packages/shared`） |

## 核心设计

- **金额全程整数（分）运算**：面积以 0.01㎡ 百分位整数参与运算，仅最终金额一步四舍五入，杜绝浮点误差
- **费用参数化 + 快照**：四项费用公式参数化（`fee_parameter` 版本化配置表），收款单固化开单时刻参数/项目名称快照——参数调整、项目改名**不影响历史单据**
- **月段台账**（`property_fee_ledger`）：已缴费月数/剩余应交费月份/重复缴费拦截的唯一事实来源，月段状态 pending/effective/void
- **多租户两级扩展**：所有表含 `company_id`，AsyncLocalStorage 租户上下文 + 订阅器自动填充，新增物业公司 = 纯数据操作零停机
- **敏感数据保护**：身份证/手机号 AES-256-GCM 密文 + HMAC-SHA256 盲索引双列存储，响应统一脱敏
- **权限即时生效**：RBAC + 项目数据范围双维授权，每请求实时查库（无缓存），越权写审计日志
- **一期收款登记模式**：业主端提交 → 收款单 pending + 月段预占（防重复支付）→ 收费员确认到账核销 / 驳回释放；预留 `PaymentChannelProvider` 支付渠道适配器（二期微信/支付宝）
- **二期框架预留**：工单/人力资源/增值服务建表契约 + 占位接口（PMS-9100）+ 菜单灰置

## 快速启动

```bash
# 1. 安装依赖（首次；pnpm 11 需在 pnpm-workspace.yaml 中 allowBuilds 放行原生依赖脚本）
pnpm install

# 2. 配置环境变量
cp .env.example apps/server/.env   # 按需修改密钥与公司名称

# 3. 构建共享包（已构建可跳过）
pnpm --filter @pms/shared build

# 4. 启动（推荐）
pnpm dev:server   # http://localhost:3000 ，Swagger：/api/docs
pnpm dev:admin    # http://localhost:5170
pnpm dev:owner    # http://localhost:5171

# 初始账号：admin / admin123（公司管理员，全部权限）
# 种子会创建演示项目「卓信花园」「滨江壹号」；业主/租户以身份证为公司内唯一身份，可跨多项目挂多套房源
```

### 二维码接入

管理端「项目管理 → 生成缴费二维码」按 `{H5_BASE}/#/verify?project={projectId}` 生成项目专属缴费二维码物料，业主扫码直达该项目的身份验证页。

## 测试

```bash
# 后端单元测试（费用引擎/身份证校验位/加密盲索引/状态机/发号器并发）
cd apps/server && npm test

# 后端集成冒烟（进程内：登录→建项目→建客户→预览→交房缴费→重复拦截→状态联动→业主验证→欠费→统计）
cd apps/server && node_modules/.bin/ts-node-transpile-only .tmp_smoke.ts

# 前端类型检查
cd apps/admin-web && npx vue-tsc --noEmit
cd apps/owner-h5 && npx vue-tsc --noEmit
```

## 数据库备份 / 还原

备份内容：业务库 `apps/server/data/pms.db`（`VACUUM INTO` 一致性快照）+ `.env`（加密密钥，还原后才能解密敏感字段）+ `excel/` 各模块表格（客户档案、收费流水、收款单、车库车位等）。Excel 便于查阅，系统还原仍以数据库快照为准。

### 管理端自动备份（推荐）

服务端内置定时备份（默认每天 **03:00**，保留 **30 天**），**Windows / Linux 均可**：

- 管理端 → **系统管理 → 备份管理**：可改时刻/保留天数、第二副本目录、立即备份、查看记录与下载（库 / Excel / 压缩包）
- 路径自动识别：相对业务库定位项目根下的 `backup/`（Windows 如 `D:\work\...\backup`，Linux 如 `/opt/pms/backup`）
- 冗余措施：`integrity_check`、SHA256、目录+压缩包、可选第二副本（本机盘符 / UNC 共享 / Linux 路径）、启动错过补跑、失败站内信
- 环境变量：`BACKUP_DIR`、`BACKUP_MIRROR_DIR`（可选覆盖；Windows 示例 `D:\pms-backups`、`\\nas\pms-backups`）

权限点：`backup:manage`（公司管理员默认具备；升级后重启一次即可由 seed 补齐）。

### 一期内网 Windows 服务器

一期若部署在物业公司内网 Windows 机：

1. 用 NSSM / pm2-windows / 计划任务 常驻 `apps/server`（保证开机自启）
2. 打开管理端「备份管理」确认运行系统为 Windows、备份根目录正确，点一次「立即备份」验证
3. 建议把「第二副本目录」设到另一块盘或 NAS（如 `E:\pms-backups`、`\\fileserver\pms-backups`），单盘故障仍可恢复
4. 脚本兜底仍可用下方 `scripts\backup-pms.ps1`（与管理端备份互为补充）

### 脚本备份（运维兜底）

**本机 / 内网 Windows：**

```powershell
# 备份 → backup/pms-yyyyMMdd-HHmmss/ 与同名 .zip（默认保留 30 份）
pnpm backup
# 或
powershell -ExecutionPolicy Bypass -File .\scripts\backup-pms.ps1 -OutDir D:\pms-backups -Keep 30

# 还原（先停后端；会再暂存当前库到 backup/pre-restore-*）
powershell -ExecutionPolicy Bypass -File .\scripts\restore-pms.ps1 -BackupPath .\backup\pms-20261210-103000.zip
```

**公网 / Linux 生产（默认根目录 `/opt/pms`）：**

```bash
bash deploy/backup-pms.sh
# bash deploy/backup-pms.sh /opt/pms /var/backups/pms 30

# 还原（会 pm2 stop/start pms-server；需输入 YES）
bash deploy/restore-pms.sh /opt/pms/backup/pms-20261210-103000.tar.gz
# YES=1 SKIP_ENV=1 bash deploy/restore-pms.sh /path/to/pms.db
```

还原后重启服务即可（表结构由启动/seed 幂等校验）。

## 授权与试用版

- License 服务部署在个人阿里云：双击 `发布License服务.bat`，管理页 `http://8.163.8.22/license/`
- 客户内网主机用 `deploy/start-customer.bat` 启动：控制台打印设备标识；未保存 License 时为试用版。登录管理端，在「系统配置」填写 License 并保存，服务端写入本机后立即校验。之后每次启动读取本地授权文件；管理端或业主端请求授权状态时再联网同步。授权服务暂时不可达时，永久授权可离线使用。授权文件拷贝到其他电脑无效
- 试用版会在菜单底部、登录页、收款单打印和业主端显示「试用版」
- License 管理页可随时设定正式使用截止、转为试用版，以及停用导出和打印。正式使用截止后转为试用版；再限制后客户档案导出、流水/统计/收款确认导出和收款单打印不可用，收费查询仍可继续
- 服务端发布构建会混淆 `apps/server/dist` 与 `packages/shared/dist`
- 本地开发默认 `LICENSE_ENFORCE=false`，不弹授权、不显示试用版

## 一键打包 / 目标机部署

开发机打包前后端部署 zip：

```powershell
pnpm pack:release   # 完整部署包，含 node_modules
pnpm pack:update    # 更新包；依赖未变时不含 node_modules
# 或双击仓库根目录 打包部署包.bat / 打包更新包.bat
```

完整包在 `release/pms-release.zip`，更新包在 `release/pms-update.zip`。首次部署解压完整包后：

- Windows：双击 `一键部署.bat`
- Linux：`bash 一键部署.sh`

以后更新把 `pms-update.zip` 放到原部署目录，再运行 `更新.bat` / `bash update.sh`。不要解压后替换整个 `app` 文件夹。脚本会保留 `app/server/data`（含授权文件 `license.lic`）、`app/server/.env` 与已有 `node_modules`。业务库缺失时启动会拒绝自动新建空库。目标机先安装 Node.js 22 安装版。脚本会检查 Node.js 22、安装后端依赖、生成 `.env` 并启动。管理端默认 `http://本机IP/`（80 不可用时为 `http://本机IP:8080/`），业主端 `/h5/`。日常可双击 `启动.bat` / `停止.bat` / `备份.bat` / `还原.bat`。还原请选清空之前、库文件更大的那份备份，并同时恢复同一次备份里的 `.env`。

## 生产部署注意

- 置 `DB_AUTO_SYNC=false` 并使用迁移脚本建表（开发环境默认自动同步）
- 必须更换 `ENCRYPTION_KEY` / `BLIND_INDEX_KEY` / `JWT_*_SECRET`
- 收款单/审计表无 update/delete 路径（防篡改）；审计日志定期归档

## 目录结构

```
├── apps/
│   ├── server/          # NestJS 后端（API /api/v1）
│   │   ├── src/common/          # 横切：租户上下文/加密/守卫/审计拦截器/异常
│   │   ├── src/database/        # 数据源/实体（4 域）/种子
│   │   └── src/modules/         # auth/user/audit/project/customer/fee-*/charging/payment/owner/statistics/notification/phase2
│   ├── admin-web/       # 管理端（登录→动态权限路由→客户/缴费工作台/打印/统计/权限/配置）
│   └── owner-h5/        # 业主端 H5（验证→欠费→缴费登记→电子收据）
├── packages/shared/     # @pms/shared：枚举/错误码/权限点/状态机矩阵/DTO 契约
└── .codeartsdoer/specs/property_mgmt/   # spec.md / design.md / tasks.md（需求与设计文档）
```

## 二期路线（已预留）

工单系统（状态机契约已建表）、人力资源（考勤/费用审批/员工）、增值服务、公众号通知（`notification_outbox` + `NotificationChannel` 注册即投递）、微信/支付宝支付渠道（实现 `PaymentChannelProvider` 注册即可）。