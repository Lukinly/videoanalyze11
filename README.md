# videoanalyze

视频转写、摘要和 AI 笔记 Web 应用。支持本地视频上传及 YouTube、B 站公开链接，提供逐字稿、章节、时间戳跳转、搜索、结果历史和导出。

首页对访客开放，提供产品示例与功能介绍。访客可以先选择本地文件或填写链接，点击上传分析、读取视频信息或顶部登录入口时再打开账号弹窗。登录、注册和找回密码在弹窗中完成，关闭弹窗或登录成功都会保留已选文件与链接；个人结果和分析接口仍要求登录。

平台链接读取成功后即可使用官方播放器预览，无需等待 AI 分析完成。分析工作台和笔记页也使用同一播放器，时间点在页内跳转，并保留“打开原视频”入口。YouTube 使用官方 IFrame API 控制跳转及同步进度；B站保留所选分P，通过官方 `t` 参数重新加载到指定时间，当前不回传连续播放进度。播放器的可用性及清晰度由原站提供，加载失败或禁止外嵌时仍可打开原站；不额外下载或缓存预览视频。

删除分析结果只影响该次任务，已删除的历史记录继续保留删除标记。同一平台链接可以重新解析，确认时刷新视频信息并为新任务保存正常标题；预览不会把已删除或已到期的结果作为已有解析。旧版本误标成“已删除的视频”的有效链接记录会自动纠正显示；原始标题已丢失时先显示平台与视频编号，可用[标题恢复命令](docs/docker-production.md#恢复旧链接记录的视频标题)从原站补回，显示为“B站视频 · 视频标题”，无需重新分析或数据库迁移。

当前项目统一在本仓库根目录维护，主线为 `main`。Web、API、Worker 和共享领域包均包含在仓库内，无需原来的两个 worktree。

## 项目结构

```text
apps/web/          React + Vite 前端
apps/api/          Fastify API、认证、任务准入和结果服务
apps/worker/       BullMQ Worker、FFmpeg、ASR、摘要、笔记与清理
packages/domain/   共享类型、Zod schema、计费和保留规则
packages/testkit/  测试辅助包
infra/             Docker Compose、Caddy、数据库备份
scripts/           本地 HTTPS、验收、备份与恢复
tests/             验收测试与 fixture 说明
docs/              部署、命令、设计和历史交接
```

PostgreSQL 保存任务、结果和积分台账；Redis 承载任务队列；MinIO 保存上传媒体。媒体解析使用 FFmpeg/FFprobe，语音识别使用 Qwen3.8-Omni-Flash 并共用 LLM 密钥，摘要与笔记使用可配置的 Anthropic 或 OpenAI 兼容 LLM。

AI 笔记按“标题、时间范围、原视频画面、正文”展示，每节只保留一个回看入口。时间范围来自所引用逐字稿的起止时间，截图选取中间的引用时刻。新分析在原片清理前提取 JPEG 并随笔记保存，共用笔记的访问权限、删除及隐私到期规则，无需额外数据库迁移。

为控制长视频的处理时间和结果大小，每份笔记最多保存 24 张截图，图片总量约 3 MB。平台视频取流失败时保留文字笔记；已有笔记如果缺少截图，可在笔记页选择同一本地原视频，在浏览器内临时补图与回看，无需重新上传或分析。原片已清理且没有本地文件时，无法补出历史画面。

## 安装与验证

以下命令均从仓库根目录执行。使用 Node.js 24+ 和仓库锁定的 pnpm 11.20.0；宿主机运行媒体集成测试需要 FFmpeg/FFprobe。

```bash
# 若系统没有 Corepack，先安装 npm install --global corepack
corepack pnpm install --frozen-lockfile
corepack pnpm typecheck
corepack pnpm lint
corepack pnpm test
corepack pnpm build
```

## 生成逐字稿

网页中，上传视频或导入平台链接并开始分析。分析完成后，在播放器右侧的「逐字稿」中点击任一段可以跳转播放，点击播放器下方的「下载逐字稿 TXT」即可保存带时间戳的全文。已有分析也可以直接下载。

在本机只生成逐字稿时，安装依赖和 FFmpeg/FFprobe，在仓库根目录的 `.env` 中设置可调用语音识别模型的 `LLM_API_KEY`，然后运行：

```bash
corepack pnpm build
corepack pnpm transcribe "课程录像.mp4"
```

命令使用现有的 `ASR_API_BASE_URL` 和 `ASR_MODEL` 配置，将第一条音轨分段发送给语音识别服务。它也接受纯音频文件，可独立于 Web、数据库和队列运行。默认在源文件旁生成 `课程录像.逐字稿.txt`，每行包含起始时间和原话。第二个参数可指定输出路径；如果目标文件已存在，命令会提示另选文件名。

## 本机快速启动（macOS，无需 Docker）

```bash
brew install postgresql@16 redis mailpit ffmpeg
# 仅首次复制；已有 .env 时保留配置
cp .env.local.example .env
# 填写 LLM 配置（语音识别复用同一枚千问密钥）后启动
corepack pnpm local:dev
```

访问 http://localhost:5173，验证码在 http://localhost:8025 查看。命令自动启动基础服务、构建、迁移和应用；Ctrl+C 停止，数据保留在 `.local/`。缺少模型凭据时 Web/API 可用，Worker 等待配置。详见 [本地运行与验证](docs/local-development.md)。

## Docker 公网部署

使用独立的生产配置：163 SMTP 发送验证码，Garage 提供自建私有视频存储，只有 Caddy 发布 80/443；数据库、SMTP 和 AI 密钥按服务分别挂载。

```bash
cp .env.production.example .env.production
node scripts/init-production-secrets.mjs
# 设置真实域名、163 发件地址和模型配置，填写服务器密钥文件并校对读取权限。
docker compose --env-file .env.production -f infra/docker-compose.production.yml up -d --build --wait
docker compose --env-file .env.production -f infra/docker-compose.production.yml exec api node dist/cli/mail-verify.js
```

具体密钥权限、仅用 Docker 初始化、管理员创建、备份与升级见 [Docker 公网部署文档](docs/docker-production.md)。原 MinIO 社区版已停止维护，旧本地 Compose 不作为新公网部署入口。

可用 `corepack pnpm verify:docker` 运行隔离的容器验收，使用本地模拟 SMTP/AI，不向外发送邮件或调用付费 AI。

## 维护资料与当前状态

- [2026-10-29 本地部署版本说明](docs/local-deployment-2026-10-29.md)
- [Docker 公网部署与 SMTP](docs/docker-production.md)
- [常用命令](docs/commands.md)
- [部署与数据保留](docs/operations.md)
- [整合来源及待修复问题](docs/consolidation.md)

已修复新上传时长探测、隐私笔记约束、队列补发和跨进程 SSE，并补齐本地启动入口。真实 PostgreSQL/FFmpeg 集成与浏览器注册上传已验证；2026-10-19 使用真实 Groq 和通义千问完成了标准、隐私模式短视频的完整分析与计费清理验收，详见 [验收记录](docs/validation-2026-10-19.md)。长视频和平台链接仍需单独验收。
