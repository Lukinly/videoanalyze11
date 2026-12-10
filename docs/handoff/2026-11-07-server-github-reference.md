# 服务器部署与 GitHub 更新参考

记录日期：2026-11-07（Asia/Shanghai）。本文件用于后续对话接手项目，记录已确认的环境、更新流程和当前问题，不包含密码、SMTP 授权码或 API 密钥。

## 1. 工作方式与运行环境

项目“十一视频笔记 / videoanalyze”实际运行在公网 Ubuntu 服务器的 Docker 中。日常更新流程为：

**本地修改代码 → 本地验证 → 提交并推送 GitHub → 服务器拉取代码 → 按需重建容器 → 验证线上行为。**

交付时分别说明“代码已推送”“服务器已部署”“线上已验证”的状态。本地文件更新或 GitHub 提交成功，不代表服务器容器已经更新。

| 项目 | 信息 |
| --- | --- |
| 本地工作区 | `/Users/workspace/videoanalyze` |
| 本地 Git 仓库 | `/Users/workspace/videoanalyze/videoanalyze` |
| 当前 GitHub 仓库 | <https://github.com/Lukinly/videoanalyze11> |
| 当前开发分支 | `main` |
| 最近已确认推送的业务代码提交 | `f69cae90e71039d33b8b66a861c3782c9c557889` |
| 服务器操作系统 | Ubuntu |
| 服务器公网 IP | `124.222.173.229` |
| 服务器登录用户 | `ubuntu` |
| 服务器项目目录 | `/home/ubuntu/Workspace/videoanalyze11` |
| 网页域名 | `https://shiyi1324.top` |
| 存储域名 | `https://media.shiyi1324.top` |
| 生产配置 | `.env.production` |
| 生产 Compose 文件 | `infra/docker-compose.production.yml` |
| 生产 Caddy 配置 | `infra/reverse-proxy/Caddyfile.production` |

本地还有 `previous-origin`，指向旧的 `Lukinly/videoanalyze` 仓库；当前更新目标为 `origin` 的 `videoanalyze11` 仓库。

上次助手尝试 SSH 登录服务器时认证失败，返回 `Permission denied`。服务器操作通常由用户在终端执行，再回传结果。后续接手时应核对实际访问权限与线上版本。

## 2. Docker 服务与配置保护

| 服务 | 用途 |
| --- | --- |
| `proxy` | Caddy，HTTPS 和反向代理入口 |
| `web` | React/Vite 前端，由 Nginx 提供静态文件 |
| `api` | Node.js / Fastify API |
| `worker` | BullMQ 后台任务、FFmpeg、转写、摘要及笔记 |
| `postgres` | PostgreSQL 数据库 |
| `redis` | 队列及相关状态 |
| `storage` | Garage，提供 S3 兼容存储 |
| `migrate` | 数据库迁移任务 |

公网主要开放反向代理的 TCP 80、443 端口；数据库、Redis、存储内部接口保留在 Docker 网络内。Compose 项目名为 `videoanalyze-production`。

服务器已有的 `.env.production`、`.local/production-secrets` 和 Docker 数据卷应予保留。密钥通过 Docker secrets 注入；不要用示例配置覆盖生产配置，不要将实际密钥写进仓库或输出完整环境变量。

API 与 Worker 的 APT、pip 安装源已默认采用清华镜像。软件包镜像源与出站代理是不同配置。

## 3. 服务器常用操作

在服务器终端定义 `dc`：

```bash
cd ~/Workspace/videoanalyze11

dc() {
  sudo docker compose --env-file .env.production \
    -f infra/docker-compose.production.yml "$@"
}
```

更新前检查服务器代码状态，再拉取：

```bash
git status --short
git remote -v
git log -1 --oneline
git pull --ff-only origin main
dc config --quiet
```

按改动范围更新服务。例如，仅修改 API：

```bash
dc build api
dc up -d --no-deps --no-build --wait --wait-timeout 180 api
dc ps
```

- 修改 Worker：将上例的 `api` 换成 `worker`。
- 修改网页：将上例的 `api` 换成 `web`。
- 同时修改多个服务：在命令末尾列出对应服务，例如 `api worker web`。
- 数据库结构变更：按生产部署文档执行迁移；最近的标题恢复功能不需要迁移。
- Git 提交号代表源码版本；容器是否已重建仍需另行确认。

日志检查：

```bash
dc logs --since 30m --tail 100 api worker proxy
```

具体的首次部署、初始化和数据库迁移流程见 [Docker 生产部署文档](../docker-production.md)。

## 4. GitHub 连接与代理约束

服务器此前通过 HTTPS 拉取 GitHub 多次超时。已为 `videoanalyze11` 添加只读 Deploy Key，并使用 GitHub 官方 SSH 443 方案。

```text
服务器私钥路径：/home/ubuntu/.ssh/videoanalyze_github
专用 known_hosts：/home/ubuntu/.ssh/videoanalyze_github_known_hosts
服务器远端目标：ssh://git@ssh.github.com:443/Lukinly/videoanalyze11.git
```

实际服务器 remote 与每仓库 SSH 配置，应先在服务器核对。保留主机密钥验证；服务器的只读 Deploy Key 用于拉取，不用于推送。

用户允许使用独立的服务器代理，但明确要求服务器不能依赖个人电脑上的梯子。当前生产 Compose 按直连设计，显式清空出站代理变量。Caddy 是网站反向代理入口，需要保留。

## 5. AI 与 SMTP 配置

### 语音识别

Groq 在国内服务器上多次返回 HTTP 403，已经切换到 Qwen。

```text
ASR_MODEL=qwen3.8-omni-flash
ASR_API_BASE_URL=https://cn-beijing.maas.qianwenaiapi.com/compatible-mode/v1
```

ASR 复用服务器现有 LLM API Key。摘要和笔记继续使用服务器实际配置的 LLM 地址与模型，不应把示例文件中的模型值当成线上实际配置。

音频转换为单声道 16 kHz PCM WAV，每块最多 120 秒，重叠 8 秒。临时网络、请求限流和服务异常只重试当前分块，包含首次调用最多 3 次。权限、参数、内容检查失败等不自动重试。

Qwen 最终失败可在 Worker 日志查找 `asr_provider_failed`，其中包含安全的错误码和请求 ID。原始响应正文、密钥、音频 Base64 不写入这些诊断信息。

短音频接口检查：

```bash
dc exec -T worker node dist/cli/asr-verify.js
```

该命令真实调用一次音频模型并使用少量模型额度；不创建分析任务或项目积分账目。已有失败任务不会因为升级自动重跑，需要重新发起分析。

### 邮件验证码

使用个人 163 SMTP，发送邮箱为 `zy_esend@163.com`，服务器地址 `smtp.163.com`，465 端口，TLS。验证码邮件此前已实际发送，用户确认收件箱收到。授权码与模型密钥保留在生产 secrets 中，本文件不记录其值。

## 6. 最近修复与验证状态

| 提交 | 内容 |
| --- | --- |
| `41abbef` | 失败、取消状态同步到整个工作台，停止等待提示并刷新积分 |
| `9644f6d` | ASR 切换至 Qwen Omni，复用 LLM 密钥 |
| `1e5082a` | Qwen 流内错误分类、当前分块重试、安全诊断日志 |
| `6f7144a` | 修复删除旧结果后，同链接新任务继承“已删除的视频”标题；已有解析入口排除删除、到期结果 |
| `f69cae9` | 提供旧视频标题恢复命令，无需重新分析或扣积分 |

最后一次全量单元与集成测试为 **511 项通过**，包含真实、隔离 PostgreSQL 的集成验证；类型检查、Lint 和构建通过。标题恢复命令还使用真实 B站元数据完成了本地实测，确认分析记录未改变、未新增积分账目。这些结果不等同于服务器上最新镜像已部署。

恢复指定视频的旧标题：

```bash
dc exec -T api node dist/cli/repair-source-titles.js \
  --url 'https://www.bilibili.com/video/BV1TLR1BGEh7'
```

实际标题为：

```text
B站视频 · 你真的理解你的心灵吗？如何整合内心的割裂，达到心灵的和谐
```

命令只补回有效记录所需的来源标题，不下载音视频，不重新转写，不创建分析或积分账目。已删除和隐私到期的记录不恢复。更多筛选参数见生产部署文档。

## 7. 当前公网访问问题：已确认腾讯云备案拦截

以下是 **2026-11-06 的实际排查结果**。截至本文件编写时，尚未收到备案完成或公网访问恢复的确认。

服务器本机使用 `127.0.0.1:443`、携带域名验证时：

- TLS 1.3 握手成功。
- Let's Encrypt 证书验证通过，域名为 `shiyi1324.top`。
- 证书有效期为 2026-10-30 至 2027-01-28。
- 首页返回 `HTTP/2 200`。

公网 HTTP **GET** 请求实际返回：

```text
HTTP/1.1 302 OK
Location: https://dnspod.qcloud.com/static/webblock.html?d=shiyi1324.top
```

助手已实际用 Safari 打开该页面，页面明确显示：

```text
网站暂时无法访问
您的网站未完成备案
使用腾讯云中国境内云资源，需在腾讯云完成备案后，方可访问
```

腾讯云该页面的公开状态查询还返回 `GovStatus=false`、`LandedStatus=false`、`Ban=false`。结合页面提示，已将当前公网访问故障定位到备案接入拦截。

服务器内部测试绕过了腾讯云公网入口，因此本机正常与公网失败可以同时发生。公网 HTTPS 握手被中断，Safari 显示“无法与服务器建立安全连接”。此前 HTTP HEAD 曾返回 Caddy 跳转，而 HTTP GET 暴露了实际的备案拦截，因此复测时应包含 GET。

下一步：

1. 在 [腾讯云 ICP 备案控制台](https://console.cloud.tencent.com/beian/manage)核对域名备案状态。
2. 尚无备案号时办理首次备案；已在其他服务商备案时办理腾讯云接入备案。
3. 审核完成并同步后，复测公网 HTTP GET、HTTPS、Safari 和媒体域名。
4. 以新测试结果确认是否恢复，再处理仍然存在的其他问题。

相关依据：[腾讯云备案概述](https://cloud.tencent.com/document/api/243/18907)、[网站 / APP 阻断相关](https://cloud.tencent.com/document/product/243/20220)。

服务器内部 HTTPS 复测命令：

```bash
curl -q --noproxy '*' -Iv \
  --resolve shiyi1324.top:443:127.0.0.1 \
  --connect-timeout 5 --max-time 15 \
  https://shiyi1324.top/
```

公网 HTTP GET 检查应从服务器之外执行，不自动跟随跳转：

```bash
curl -q --noproxy '*' -sS -D - \
  --connect-timeout 5 --max-time 15 \
  http://shiyi1324.top/
```

## 8. 后续协作约定

- 优先围绕实际服务器环境定位线上问题，按改动范围构建服务。
- 用户偏好直接完成已授权的常规修复与验证，减少重复确认；缺失关键信息时再询问。
- 保留生产配置、密钥和持久数据；输出诊断时控制敏感信息。
- 发布代码和验证服务器状态分别记录，尚未验证的部署结果明确标注。

