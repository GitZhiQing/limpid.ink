# 部署与运维

写给用 Docker 部署 Limpid.Ink 的人。部署相关文件都在 `deploy/`：Dockerfile、compose 与反向代理 overlay、入口脚本、密钥初始化、配置和反向代理样例。所有配置都在 `deploy/compose.env`（从 `deploy/compose.env.example` 复制）和 compose 文件里，应用本身不提供部署方面的设置界面。

## 1. 使用发布的镜像

推荐直接使用[发布的镜像](https://github.com/GitZhiQing/limpid.ink/pkgs/container/limpid.ink) `ghcr.io/gitzhiqing/limpid.ink`，支持 linux/amd64 与 linux/arm64。每个版本都经过完整的类型检查、单元测试和浏览器测试后才发布。服务器上不用安装依赖，也不用构建，内存小的机器也能部署。

每次发版会推送三个标签。以 `v0.16.0` 为例：

| 镜像标签 | 含义 |
| --- | --- |
| `0.16.0` | 固定版本，**推荐**。升级和回滚时明确指定版本 |
| `0.16` | 跟随这个次版本的最新修复 |
| `latest` | 最新发布 |

`deploy/compose.env.example` 里的 `LIMPID_IMAGE` 已固定到所在版本的镜像。检出哪个版本的仓库，复制出来的配置就指向哪个版本的镜像，compose 文件和镜像自然配套。不建议使用 `latest`：一次 `pull` 可能跨过需要迁移的版本，回滚时也找不到原来的镜像。

如果确实需要在服务器上自己构建，见[第 10 节](#10-在服务器上自己构建)。

## 2. 资源需求

| 场景 | 内存 | 说明 |
| --- | --- | --- |
| 运行，空闲 | 约 90 MB | 单个 Node 进程；加载 IP 属地库后另占约 120 MiB |
| 运行，处理图片时 | 约 200 MB，峰值约 400 MB | 上传接近上限（4000 万像素）的照片并生成多种尺寸时。应用同时最多处理两张图片，一次粘贴再多张，峰值也不会跟着涨。峰值取自容器的 cgroup 记录，包含可回收的文件缓存 |
| 在服务器上构建镜像 | 至少 1 GB | 只有自己构建时才需要。8 核机器上，1 GB 上限能完成构建，768 MB 时构建进程被系统杀掉 |

以上是在 linux/amd64、8 核机器上实测的数字。

- 容器内存上限默认 `2g`，留足了余量，可以用 `LIMPID_MEMORY_LIMIT` 调低（例如 `768m`）。实测 `512m` 时，连续处理多张 4000 万像素的照片、同时发起 9 个上传并做完整备份，进程都没有被杀；不建议低于这个值，上限太低时进程会被杀掉后自动重启。
- 磁盘：数据卷存数据库和图片原图及派生尺寸，图片总量受 `MEDIA_QUOTA_BYTES`（默认 2 GiB）限制；备份卷里每份完整备份都包含全部原图，按保留的份数估算。

## 3. 数据卷放在哪里

默认使用两个命名卷：`blog_data`（数据库和图片）和 `blog_backups`（备份）。想放到宿主机的指定目录，在 `compose.env` 里写路径即可，不用改 compose 文件：

```bash
sudo mkdir -p /srv/limpid/data /srv/limpid/backups
sudo chown 1000:1000 /srv/limpid/data /srv/limpid/backups
sudo chmod 700 /srv/limpid/data /srv/limpid/backups
```

```ini
LIMPID_DATA_VOLUME=/srv/limpid/data
LIMPID_BACKUP_VOLUME=/srv/limpid/backups
```

目录要先建好并交给 uid 1000：不存在的目录会被 Docker 以 root 身份创建，应用写不进去，启动时会提示无法打开数据目录锁。不要对数据卷执行 `docker compose down -v` 或 `prune`。

数据卷根目录默认由应用自动保存登录设备用的离线 IP 属地库 `dbip-city-lite.mmdb`（见[登录设备的 IP 属地](#登录设备的-ip-属地)）。它不随仓库、镜像或博客备份分发；升级镜像不会删除它，迁移到新的数据卷或宿主机目录时会自动重新下载，不能联网时需手动放置。

## 4. 首次启动

1. 在[发布页](https://github.com/GitZhiQing/limpid.ink/releases)选定版本。以下命令在同一个终端执行，`VERSION` 填不带 `v` 的版本号：

   ```bash
   VERSION=0.16.0
   git clone --branch "v${VERSION}" https://github.com/GitZhiQing/limpid.ink.git
   cd limpid.ink
   ```

2. 生成 `deploy/secrets/` 下的两个密钥文件：

   ```bash
   node deploy/init-secrets.mjs
   ```

   服务器上没有 Node.js 时，用镜像里的 Node 生成，效果相同（文件属于当前用户，权限 600）：

   ```bash
   docker run --rm -u "$(id -u):$(id -g)" -v "$PWD/deploy:/deploy" "ghcr.io/gitzhiqing/limpid.ink:${VERSION}" node /deploy/init-secrets.mjs /deploy/secrets
   ```

3. 复制配置样例，修改 `deploy/compose.env`。把 `APP_URL` 填为博客的实际访问地址，仅在首次使用空数据卷时将 `LIMPID_INITIALIZE_DATABASE` 设为 `1`。`LIMPID_IMAGE` 已指向所选版本的镜像。

   ```bash
   cp -n deploy/compose.env.example deploy/compose.env
   ```

4. 拉取镜像并启动：

   ```bash
   docker compose --env-file deploy/compose.env -f deploy/compose.yaml pull
   docker compose --env-file deploy/compose.env -f deploy/compose.yaml up -d
   ```

5. 浏览器打开 `/admin`，创建唯一的作者账号。这个页面先到先得，启动后请立即完成；账号创建后页面关闭，以后从登录页进入。
6. 把 `LIMPID_INITIALIZE_DATABASE` 改回 `0`。它只用于第一次在空数据卷上建库；数据卷挂错时，应用会拒绝启动，而不是建一个空站点。
7. 登录设备的 IP 属地默认开启：应用启动后会把 DB-IP 城市库自动下载到数据卷根目录 `/app/data/dbip-city-lite.mmdb`，缺失或过期时自动补齐，并按月更新，无需手动安装。服务器不能访问 `download.db-ip.com` 时，可设 `LIMPID_AUTO_IP_DATABASE=0` 并按[登录设备的 IP 属地](#登录设备的-ip-属地)手动放置；自动化部署无需额外安装步骤，但应确认容器可联网或文件已就位。

忘记密码时在服务器上重设，同时让所有设备退出登录：

```bash
docker compose --env-file deploy/compose.env -f deploy/compose.yaml exec -it app node ops/admin.mjs reset
```

## 5. 接在反向代理后面

应用只提供 HTTP，TLS、证书和跳转都由前面的 Caddy 负责。下面三处必须对上：

| 位置 | 要写的内容 |
| --- | --- |
| `deploy/compose.env` | `APP_URL` 写公开的 HTTPS 地址；`PROXY_SECRET_SOURCE` 指向 proxy-secret 文件；`CADDY_NETWORK` 写 Caddy 所在的 Docker 网络 |
| 启动命令 | 叠加 `-f deploy/compose.caddy.yaml`：它打开可信代理模式、不再向宿主机发布端口、把应用接入 Caddy 的网络 |
| Caddy | 参考 `deploy/Caddyfile.example`：`reverse_proxy limpid-ink:3000`，并用 `header_up` 带上 `X-Limpid-Client-IP {client_ip}` 和 `X-Limpid-Proxy-Key`；后者的值是 proxy-secret 文件的内容，例如放进 Caddy 的环境变量 `LIMPID_PROXY_SECRET` |

```bash
docker compose --env-file deploy/compose.env -f deploy/compose.yaml -f deploy/compose.caddy.yaml up -d
```

应用只在代理密钥对上时才采用 `X-Limpid-Client-IP`，所以访客伪造这个头没有用。

**确认配置生效**：登录后台，打开「设置 → 账号与安全」，看下面的“登录设备”。当前设备显示你的公网 IP，就说明配好了。

- **IP 为空**：密钥没对上，或 Caddy 没带这两个头。此时应用把所有请求当作来源不明：登录限流全站共用一个计数，会话不记录 IP。核对 Caddy 环境变量里的值和 proxy-secret 文件内容是否一致（注意不要多出换行）。
- **显示的是 CDN 的地址**：前面还有 CDN（例如 Cloudflare 代理）时，Caddy 直接看到的是 CDN。在 Caddy 全局配置的 `servers` 里用 `trusted_proxies` 列出 CDN 的地址段（Cloudflare 再加 `client_ip_headers CF-Connecting-IP`），`{client_ip}` 就会变成访客的地址。写法见 `deploy/Caddyfile.example` 开头的注释。应用这边不用改。

### 登录设备的 IP 属地

**默认开启，无需手动安装。** 仓库、镜像和博客备份不带这个库；应用会把 DB-IP City Lite 城市库自动下载到数据卷根目录 `/app/data/dbip-city-lite.mmdb`（从源码运行时是项目根目录的 `data/`），并在跨月后自动更新。升级镜像不会删除数据卷里的文件；更换数据卷或宿主机目录后会自动重新下载。

登录设备只根据会话已有的 IP 显示网络出口属地，不是设备实时位置。没有公网 IP、使用代理或移动网络时，可能无法识别或与实际所在城市不同。属地匹配完全在本机进行，不会把 IP 发给第三方；自动下载只会匿名获取 `https://download.db-ip.com/free/dbip-city-lite-YYYY-MM.mmdb.gz` 这个静态数据库文件，不携带站点或访客信息。

文件位置固定如下，**不要放进 `current/`**：

```text
/app/data/                       数据卷根目录（命名卷 blog_data 或 LIMPID_DATA_VOLUME）
├── dbip-city-lite.mmdb          自动下载或手动放置的 IP 属地库
└── current/
    └── blog.sqlite              博客数据库在这里，IP 库不放在这里
```

- **自动下载**：应用启动后若缺少库会在后台下载；首次打开「设置 → 账号与安全 → 登录设备」且存在公网登录 IP 时如仍未完成会再等待最多 15 秒。下载约 60 MB，解压后约 120 MiB，加载后按需占用约 120 MiB 内存；下载未完成会继续在后台进行，完成后刷新页面即可。服务端读库缓存 60 秒。库内发布日期进入新月份后，后续查询会在后台下载新月版本。下载或校验失败时继续使用旧库或只显示原 IP，10 分钟后重试，不影响设备退出等操作。下载的文件写在数据目录，容器保持只读根文件系统也能工作。
- **关闭自动下载或服务器不能联网**：在 `deploy/compose.env` 设置 `LIMPID_AUTO_IP_DATABASE=0`，再手动放置文件。也能在开启自动下载时手动放库：当月文件不会被覆盖，过期后由应用更新。

手动安装或更新时：

1. 在 [DB-IP City Lite 下载页](https://db-ip.com/db/download/ip-to-city-lite) 选择 **MMDB** 版本，解压 `.mmdb.gz`，按下载页核对解压后文件的 SHA1。不要使用 CSV、压缩包或其他类型的库。
2. 将解压文件命名为 `dbip-city-lite.mmdb`，放到数据卷根目录 `/app/data/dbip-city-lite.mmdb`，文件需对运行用户（uid 1000）可读。使用命名卷时在项目根目录执行并核对：

   ```bash
   docker compose --env-file deploy/compose.env -f deploy/compose.yaml cp ./data/dbip-city-lite.mmdb app:/app/data/dbip-city-lite.mmdb
   docker compose --env-file deploy/compose.env -f deploy/compose.yaml exec app ls -l /app/data/dbip-city-lite.mmdb
   ```

   使用宿主机目录挂载（设置了 `LIMPID_DATA_VOLUME`）时，直接把文件放到宿主机数据根目录，例如 `/srv/limpid/data/dbip-city-lite.mmdb`。上面的 `ls -l` 应能列出文件且其他用户有读权限；没有时执行 `docker compose --env-file deploy/compose.env -f deploy/compose.yaml exec -u 0 app chmod 644 /app/data/dbip-city-lite.mmdb`。
3. 打开「设置 → 账号与安全 → 登录设备」，公网 IP 前应显示属地（如 `中国香港 103.151.172.34`），表格下方出现“IP 属地仅供参考。数据来自 DB-IP”。更新库时先校验新文件，再完整替换，最多等 60 秒（读库缓存）或重启应用后刷新页面。缺失、损坏、路径放错或无匹配时只保留原 IP，不影响设备退出等操作。数据库按月发布。

数据来自 [DB-IP](https://db-ip.com/)，采用 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 许可。应用只在展示时做地名中文匹配，不修改原库；使用结果的页面需保留来源链接。离线文件不随仓库、镜像或博客备份分发。

## 6. 升级与迁移

先查看目标版本的发布说明，以「升级提示」里的“数据库迁移”一行为准。迁移基线收拢后的版本把历史迁移合并成单一基线：v0.17.0 的旧库识别存在缺陷，请直接升级到 v0.17.1 或更高版本。从 v0.16.0 升级需显式执行一次迁移确认，应用会补齐评论网站列并登记基线记录，不改写已有内容；v0.16.0 之前的数据库请先升级到 v0.16.0，再升级到 v0.17.1 或更高版本。已有站点保持 `LIMPID_INITIALIZE_DATABASE=0`，它只用于在空数据卷上首次建库。

1. 在后台「设置 → 备份与导出」点「立即备份」，等待校验通过。若设置尚未保存，先保存或撤销。
2. 检出目标版本（例如 `git fetch --tags && git checkout v0.16.0`），对照新版 `deploy/compose.env.example` 补齐新增配置，不要覆盖已有的 `deploy/compose.env`。
3. 把 `deploy/compose.env` 里 `LIMPID_IMAGE` 的版本号改成新版本，然后：

   ```bash
   docker compose --env-file deploy/compose.env -f deploy/compose.yaml pull
   docker compose --env-file deploy/compose.env -f deploy/compose.yaml up -d
   ```

旧镜像会留在本机，回滚时把版本号改回去、恢复配套的数据即可；镜像和数据要配套，不要混用。

4. 升级后核对登录设备的 IP 属地：打开「设置 → 账号与安全」确认显示属地和 DB-IP 来源。默认自动下载的库保存在数据卷根目录 `/app/data/dbip-city-lite.mmdb`（**不是** `/app/data/current/`），正常升级不会删除；缺失或过期时应用会自动下载，最多等 15 秒后刷新。若关闭了自动下载（`LIMPID_AUTO_IP_DATABASE=0`），按[登录设备的 IP 属地](#登录设备的-ip-属地)手动放置。自动化部署无需额外安装步骤，但应确认容器能访问 `download.db-ip.com` 或文件已就位。

新版本需要迁移数据库时，应用会拒绝启动并说明原因，不会悄悄改表。两种迁移方式任选：

- 在 `compose.env` 里把 `LIMPID_APPLY_MIGRATIONS` 设为 `1` 启动一次，完成后改回 `0`。迁移前会自动做一份完整备份。
- 停掉应用后单独执行：

  ```bash
  docker compose --env-file deploy/compose.env -f deploy/compose.yaml stop app
  docker compose --env-file deploy/compose.env -f deploy/compose.yaml run --rm app node ops/migrate.mjs
  docker compose --env-file deploy/compose.env -f deploy/compose.yaml up -d
  ```

应用运行时持有数据目录锁（`/app/data/.app.lock`）。迁移命令拿不到这把锁时会拒绝执行并提示先停机，用 `run` 还是 `exec` 都一样；第二个应用实例也会因此拒绝启动并说明原因（退出码 75）。

## 7. 备份与恢复的命令行

后台「设置 → 备份与导出」提供两个操作：

- 「导出 Markdown」下载文章草稿、公开版和配图，不含小记、评论、账号和站点设置，不能用来恢复整个站点。
- 「立即备份」把数据库（含私密评论）、全部图片和有效配置留在服务器，完成后自动校验。页面显示最近一次完整备份的时间。

完整备份含私人内容和有效配置，务必保存在受保护的位置。迁移前快照不能代替日常备份；有需要时在部署环境定期调用 `create`，并将备份另存至其他设备。博客本身不定时备份，也不自动清理。

查看历史、单独校验、导出完整副本和恢复均在服务器执行，不需要原站后台能打开。容器里用 `node ops/backup.mjs <操作>`：

```bash
docker compose --env-file deploy/compose.env -f deploy/compose.yaml exec app node ops/backup.mjs create
```

| 操作 | 作用 |
| --- | --- |
| `create` | 完整备份数据库、全部图片和有效配置，并逐个核对 |
| `list`、`verify --id <编号>` | 列出备份；核对一份备份是否完好 |
| `export --id <编号> --to <新目录>` | 把备份复制到别处（含私人内容和密码哈希，放在受保护的位置） |
| `retention` | 仅在命令行列出保留建议，从不删除 |
| `check` | 只读检查当前站点数据库、图片和公开内容 |
| `audit --page 1` | 只读查看操作记录摘要，按时间倒序每页 25 条 |
| `restore --id <编号>` | 把备份恢复到独立目录，不动现有数据；原数据丢失时用 `--from <备份目录>` |
| `plan --id <恢复编号>` | 输出切换与回滚步骤 |

在源码目录里，用 `npm run backup:create` 创建备份，用 `npm run backup:list` 找到编号，再用 `npm run backup:verify -- --id <编号>` 校验。需要恢复时，先用 `npm run restore:stage -- --id <编号>` 生成独立副本，再用 `npm run restore:preview -- --id <恢复编号>` 在本机预览；`npm run restore:plan -- --id <恢复编号>` 只列出步骤，不自动切换。站点检查和操作记录分别使用 `npm run maintenance:check`、`npm run maintenance:audit -- --page 1`。以上命令默认针对正式数据，开发环境在 npm 参数分隔符 `--` 后加 `--local`。`npx tsx scripts/backup.ts --help` 查看完整说明。

## 8. 确认运行的是哪个版本

- `GET /api/health` 返回 `status`、`version` 和 `revision`（构建时的提交，前 12 位）。
- 容器启动日志第一行显示版本和构建时记录的提交。
- 发布镜像带有 OCI 标签 `org.opencontainers.image.version` 和 `org.opencontainers.image.revision`。检查当前运行的镜像：

  ```bash
  docker compose --env-file deploy/compose.env -f deploy/compose.yaml images app
  ```

  需要查看完整标签时，用上面列出的镜像 ID 执行 `docker image inspect 镜像ID --format '{{json .Config.Labels}}'`。

## 9. 搜索引擎收录

默认允许收录：`robots.txt` 只挡后台和接口，并列出站点地图。在 `compose.env` 里设 `LIMPID_ALLOW_INDEXING=0` 后重启，`robots.txt` 改为全站禁止抓取、不再列出站点地图，所有公开页面带上 `noindex, nofollow`。

这只能阻止以后的收录。已经进入搜索结果的页面，需要到对应搜索引擎的站长工具里申请移除。

## 10. 在服务器上自己构建

只在需要修改代码、或者用不了 ghcr.io 时才这样做。构建至少要 1 GB 内存（见第 2 节）；服务器可用内存不到 1.5 GB 时，构建期间还要给正在运行的服务留出空间，容易失败。

在 `compose.env` 里把镜像改成本地名字，并记下提交，让健康检查和镜像标签能报告版本：

```ini
LIMPID_IMAGE=limpid-ink:local
LIMPID_REVISION=<git rev-parse HEAD 的输出>
```

启动时加上 `--build`：

```bash
docker compose --env-file deploy/compose.env -f deploy/compose.yaml up -d --build
```
