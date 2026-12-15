# Plateau Detective · Hevy Labs

## 本地运行

本机已用 Node.js 22.20.0 验证。需要 Node.js 22.13 或更新版本。应用没有第三方运行依赖，启动 demo 不需要安装包、不需要外网或账号。在 PowerShell 进入本目录，再运行一行启动命令。

```powershell
Set-Location -LiteralPath 'E:\T3 PROJECT\漏洞赏金\hevy-labs-backend'
node --env-file-if-exists=.env src/start.mjs
```

本机也可用 `npm.cmd run start:local`。若未创建本地配置，启动时提示找不到可选文件可以忽略。看到 ready 后打开 [离线 demo](http://localhost:3000/?mode=demo)。运行期间保持本地服务开启，结束时按 Ctrl+C。集成页要通过本地地址打开。旁边目录中的原型继续支持双击打开。

### 给评委的 45 秒演示

1. 打开 Bench，比较 W08 与 W09–12 的最高估算。查看红色菱形、虚线和原始组表。换到 Squat 看有进步的例子。
2. 在 Volume 点胸肌 W11，再读 48 推 / 32 拉的分布。点 Coach 中的动作名回到证据，逐条检查依据、处方和预期效果。
3. 选择 Choose exercises，勾选一个或多个动作，在 Review selected 里核对列表与 JSON。Keep editing 或 Esc 取消，Confirm simulation 生成本地回执。改选会清除旧回执。demo 不会向 Hevy 写入。
4. 配置了模型后，展开 Ask AI for a second opinion，阅读数据说明，主动点击才调用。离线或没有配置时保留规则教练。

## 本地填写与登录

在开发者门户核对 OAuth 应用 Plateau Detective。开发回调登记值须逐字符匹配，默认是 **`http://localhost:3000/oauth/callback`**。使用同一主机名访问首页，避免混用 localhost 和 127.0.0.1。应用需具备 `read-workout`、`read-exercise`、`modify-routine`。最后一项也允许读取计划。权限由建应用时的设置决定。

需要真联调时，在本目录复制空模板为本地配置，仅在电脑上编辑。以下命令仅在文件还不存在时创建它。

```powershell
if (-not (Test-Path -LiteralPath .env)) { Copy-Item -LiteralPath .env.example -Destination .env }
```

| 变量名 | 填写时机 |
| --- | --- |
| `PORT` | 可选，本地默认 3000，改端口时同步核对回调。平台一般自动注入 |
| `HEVY_CLIENT_ID` | 真实 OAuth 联调必填 |
| `HEVY_CLIENT_SECRET` | 真实 OAuth 联调必填，仅在服务端读取 |
| `HEVY_REDIRECT_URI` | 回调不同于默认值时填写，使用独立路径，不带查询或片段 |
| `QWEN_API_KEY` | 百炼通用业务空间密钥（`sk-ws-`，不使用 Token Plan 或 Coding Plan）；配置任一 Qwen 连接变量时不会退回其他供应商 |
| `QWEN_BASE_URL` | 必须是 `https://{workspace}.cn-beijing.maas.aliyuncs.com/compatible-mode/v1` |
| `QWEN_MODEL` | 默认 `qwen-plus`；可显式选同一业务空间支持的 Qwen JSON 模式模型 |
| `QWEN_HEVY_ENABLED` / `QWEN_HEVY_RETENTION` | 部署开关；值为 `true` 时可启用，另须提供公开展示的英文留存说明。不设置时关闭真人 AI；即使启用也必须由用户主动点击发送。 |
| `MODEL_BASE_URL` | 可选，默认 `https://api.deepseek.com`。使用 HTTPS 基址，可带路径前缀，末尾自动追加 `/chat/completions`。不带账号、密码、查询或片段 |
| `MODEL_NAME` | 默认 `deepseek-flash`。使用其他兼容网关时显式指定模型 |
| `MODEL_API_KEY` | 可选，只配置在服务端。它会发给上方指定的服务商，切换服务商时同步更换 |
| `DEEPSEEK_API_KEY` | 只使用 DeepSeek 官方接口时，可单独设置此项，避免把密钥发送给自定义网关 |
| `MODEL_USER_DAILY_LIMIT` | 单个 Hevy 账号每日 AI 请求上限，默认 10。匿名 Demo 按来源 IP 分配访客额度 |
| `MODEL_IP_DAILY_LIMIT` | 同一来源 IP 的访客和账号合计每日上限，默认 20 |
| `MODEL_GLOBAL_DAILY_LIMIT` | 单实例全站每日上限，默认 100 |

模板保持空白。`.gitignore` 已忽略本地配置。请勿在聊天、命令行参数、录屏、提交记录或日志中放入凭据。修改后重启。两个 Hevy 变量都存在时首页出现 **Connect Hevy**。先看权限说明，再跳转到 Hevy 同意授权。回到页面会加载真人数据，已连接时用 **Try demo** 与 **Load my Hevy data** 切换。无工作组或读失败时会显示有原因说明的 demo。切回 demo、重新加载历史或重新生成建议都会让旧草稿失效。

**真实模式的 Create in Hevy 会新建 routine。** 此按钮仅在勾选并预览后出现。免费账号在训练项目以外最多有 4 个计划。遇到保存结果不明，请先在 Hevy 检查，应用不会自动重发。Sign out 清除本地会话。要撤销授权，请到 Hevy 个人设置中的 Apps and AI plugins 操作。

## 实现约定

- `GET /auth/login` 发起授权，回调经服务端换令牌。`POST /api/logout` 清除会话。服务端使用内存会话，最长 8 小时，草稿有效期 15 分钟，过期立即拒用，每分钟清理一次。服务重启后需要重新连接。浏览器仅持有 HttpOnly 的随机会话标识。
- `GET /api/dashboard?mode=demo` 与 `GET /api/dashboard?mode=live` 共享 `lifts`、`workouts[{week,day,sets:[{lift,kg,reps,type}]}]`、`analysis`、`volume`、`balance`、`previous`、`flagged` 和 `plan`。两者均返回 `lifts[].weighted` 布尔值、`draftId` 与 `routineCount`。demo 的动作全部为负重，后两项固定为 `null`。真人动作由模板 ID 关联，计划只回传总数，草稿标识仅用于当前会话。空账户不会给演示动作签发真实写入草稿。
- 按上海日期取含当天的最近 84 天，由早到晚每 7 天一组。窗口每天移动。依据公开分页契约逐页读到末页，仅将窗口内的训练送入分析。大账号首读可能较慢。切到 demo 或登出可中止读取。
- normal、failure、dropset 各计一个工作组，主肌群记一次。只给 weight_reps 正重量、1–10 次组估算 e1RM。单次使用实际重量，其余用 Epley。取每周最佳未舍入数值，W09–12 逐周都有数据且峰值未超过 W08 才标红。W08–12 任一周缺失显示数据不足。缺少 W12 合格组的动作不推荐写入。
- 推拉按主肌群近似。胸、肩、肱三头计推，上背、背阔、斜方、肱二头计拉。按部分英文动作名纠正硬拉、深蹲、反向飞鸟等。自定义动作和非英文命名可能需要复核。
- `POST /api/coach` 由用户主动触发。初次加载只使用本地规则。发送的仅是动作类别、W08 基准、近四周峰值、最新最佳组、停滞标记及两期推拉组数；真人数据在默认配置下不会发送给模型。公开隐私说明在 `/privacy`，首页和授权前均有入口。
- `POST /api/routines` 只接受有效本人会话、未过期草稿、明确确认、勾选 ID 和匹配的预览体。服务端从提案重建请求，实际发送到 Hevy 的只有 routine。单会话内同一内容去重，明确拒绝后需重新预览。去重记录随进程或会话结束而清除。写入超时、断网、5xx 都按结果未知处理。
- 每个请求由服务端生成独立的 `X-Request-Id`。诊断仅向标准错误输出 JSON 的 `requestId`、`stage`、`category`、`status` 四项。状态码指问题发生的环节，例如模型返回 429 时客户端仍可能得到 200 和规则方案。不会记录 URL、请求体、原始异常、凭据或令牌。

## 可选 AI 教练

- 默认使用 [DeepSeek Chat Completions](https://api-docs.deepseek.com/api/create-chat-completion/)。按 [JSON Output 指南](https://api-docs.deepseek.com/guides/json_mode/) 请求 `json_object`，提示词提供格式示例。关闭思考模式，最多输出 500 tokens。自定义兼容网关也使用 JSON 模式，不附带 DeepSeek 专属参数。
- 仅保留旧版 `OPENAI_API_KEY` 和可选 `OPENAI_MODEL` 时，沿用 OpenAI 官方端点、严格 JSON Schema 及 `store: false`。供应商专用密钥只用于对应官方域名。新通用变量优先。未配置、无效地址或无匹配凭据时，页面保留规则版。
- 每次最多三个动作。服务端校验返回数量和字段，`choice` 只允许 `reduce`、`repeat`、`trim`，`reason` 只允许最长 160 字符的纯文本。空白、截断、拒答、任一项不合格、超时（8 秒）或上游错误均整批回退规则，不自动重试。页面分别标注服务商、训练证据与模型理由。重量、组次始终由服务端计算，理由不进入 Hevy 计划，保存仍需本人预览确认。
- 三项日限额均按上海时间零点重置。留空取默认值，填写非负十进制安全整数。任一项为 0 或格式无效时只返回规则版。每个账号或匿名访客每 60 秒最多 3 次，每个进程最多并发两次上游请求。超限后页面说明原因并显示规则计划。
- 每次获准的 AI 请求都计入三项日限额，包括上游失败、固定 Demo 的并发合并及 10 分钟内命中成功缓存的请求。被限流、无配置、无可分析动作和普通页面加载不计。真人 AI 结果不缓存。计数在单进程内存中，重启会清零，多实例不共享，仍需设置供应商侧费用控制。
- 从 OAuth 返回的 `user_id` 生成进程内的不可逆标识。重新登录、刷新令牌和切换 Demo 共用账号额度，未返回标识的已登录用户共享保守额度。IP 也只以带密钥的摘要计数。仅在 HTTPS 站点经本机回环代理且 `X-Forwarded-Proto` 为 `https` 时采用单个有效的 `CF-Connecting-IP`，其他情况使用直连地址。部署时应确保本机代理由 cloudflared 管理并覆盖此请求头，其他代理后的访客可能共用同一额度。
- Qwen 使用百炼 OpenAI 兼容的 Chat Completions 接口，`json_object` 且 `enable_thinking: false`。真人 AI 只能用 Qwen，且必须由用户主动点击确认发送。运营方仍需按 [Hevy 开发者条款](https://developers.hevy.com/terms) 核实批准范围、合法处理依据和告知同意，确认供应商的 API 留存期限并以书面协议禁止训练和其他复用，同时补上实际隐私联系渠道。

## 免费部署

本轮只做代码与本机模拟验证，未注册或发布。两条路径都选单实例，项目根目录为包含 package.json 的 hevy-labs-backend。Node.js 需满足 `>=22.13.0`。构建可用 `npm ci --omit=dev --ignore-scripts`，启动用 `npm start`，直接执行 `node src/start.mjs`。平台启动只读进程环境。本地读配置文件使用上面的命令或 `npm.cmd run start:local`。

| 平台 | 平台注入 | 公网地址配置 | 开启 Hevy 登录 | 可选模型 |
| --- | --- | --- | --- | --- |
| Railway | `PORT` | `HEVY_REDIRECT_URI` | `HEVY_CLIENT_ID`、`HEVY_CLIENT_SECRET` | `MODEL_API_KEY`、`MODEL_BASE_URL`、`MODEL_NAME` |
| Render Free | `PORT` | `HEVY_REDIRECT_URI` | `HEVY_CLIENT_ID`、`HEVY_CLIENT_SECRET` | `MODEL_API_KEY`、`MODEL_BASE_URL`、`MODEL_NAME` |

### Railway 首选路径

1. 选择 Node 服务，设置项目根目录、构建和启动命令，在 Networking 生成公网域名。健康检查填 `/healthz`。
2. 按上表在 Variables 设置变量，按下节登记公网回调。保持 **Serverless 关闭**，让服务在试用额度内常驻。试用有时间和费用上限，官方说明为一次性 5 美元或最多 30 天，先到为准。试用结束进入按月有限额度的 Free 方案。赛前检查剩余额度和账号的外网访问资格，不能把试用视为永久在线保证。
3. 参考 [Railway 试用说明](https://docs.railway.com/pricing/free-trial)、[Serverless](https://docs.railway.com/deployments/serverless)、[网络与转发头](https://docs.railway.com/networking/public-networking/specs-and-limits) 和 [健康检查](https://docs.railway.com/deployments/healthchecks)。

### Render Free 路径

1. 新建 Web Service，选择 Node 和 Free 实例，配置根目录、构建、启动命令、环境变量和 Health Check Path `/healthz`。用分配的公网域名登记回调。
2. 官方说明空闲 15 分钟后会休眠，下一次 HTTP 请求会触发唤醒，通常约 1 分钟。演示前可访问 `/healthz` 等待 200，再打开 demo 或重新登录。参考 [免费层限制](https://render.com/docs/free)、[端口与 HTTPS](https://render.com/docs/web-services) 和 [健康检查](https://render.com/docs/health-checks)。

### 回调、代理与会话

- 在 Hevy 开发者门户添加实际公网域名下的 `https://<公网域名>/oauth/callback`，在平台将 `HEVY_REDIRECT_URI` 设置为完全相同的地址。用该域名访问页面，域名变更时同步修改两处。本机地址可单独保留。仅展示公网 demo 也要指定这个公网地址，以便确定允许的 Host。无需为 demo 填入账号凭据。
- 监听 `0.0.0.0` 及平台提供的 `PORT`，默认 3000。公网采用平台终止 TLS 的模式，需由平台强制 HTTPS，保留实际 Host，只允许私网代理访问源服务。应用严格匹配配置的公网域名，不使用转发头生成域名或选择 Cookie 属性。公网回调跳转固定为配置的 HTTPS 来源，Cookie 使用 __Host- 前缀、Secure、HttpOnly、SameSite=Lax。单值 HTTP 协议提示只触发安全升级，非安全写请求和混合协议头会被拒绝。无转发头时按配置来源处理，应用本身不提供 TLS。
- `GET /healthz` 和 `HEAD /healthz` 可由平台内部主机直接探活，不读会话、不调用 Hevy 或模型。平台日志也应排除回调查询串、Cookie、请求体与授权头。配置模型可能产生额外费用，公开演示前请评估用量控制。
- 重启、重新部署或休眠回收进程会清除令牌、草稿与提交记录，唤醒后需要重新登录并重新勾选。对结果不明的写入先在 Hevy 核对。多实例部署须另行提供共享会话、刷新互斥和持久化去重。

## 自动测试

```powershell
npm.cmd test
npm.cmd ci --ignore-scripts --no-audit --no-fund
npm.cmd run test:all
```

第一条只用 Node 内置测试。第二条只在缺少浏览器测试依赖时需要，安装锁定版本的 playwright-core。第三条跑完整测试并更新截图，需要本机 Chrome。测试以程序生成的临时假凭据和模拟响应运行，不读取本地配置。要单独重拍原型基线，在保留相邻原型目录时用 `node test/before.mjs`。

## 目录

| 路径 | 内容 |
| --- | --- |
| `src/start.mjs`、`src/app.mjs`、`src/diagnostics.mjs` | 监听、探活、同源 API、降级与脱敏诊断 |
| `src/auth.mjs`、`src/hevy.mjs` | OAuth、轮换、分页与上游错误 |
| `src/demo.mjs`、`src/analysis.mjs` | 原型合成数据、映射和计算 |
| `src/coach.mjs`、`src/approval.mjs` | 教练、草稿、确认与防重复 |
| `public/` | 原型副本、样式、图表、交互和前后端共用 payload 构造 |
| `test/`、`evidence/` | 测试、原型对照、离线验收截图及运行记录 |
| `SUMMARY.md` | 官方核实清单、前端评审、结果与未核实项 |
