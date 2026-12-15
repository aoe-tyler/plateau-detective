# Plateau Detective · Hevy Labs 本地交付

2026-12-14 北京时间 · Windows · [启动说明](README.md) · [最新全量测试输出](evidence/review-list-markers-tests.txt)

**最新本地复测通过 47 项后端测试（含子测试）和 10 个 Chrome 场景。** 原型保留，集成版在独立目录。离线演示与模拟账号读写已验收。所有 Hevy 授权、令牌、训练、写入和模型测试均使用本地假数据。仅核查了官方公开资料，未登录用户账号，未更改 OAuth 应用、部署、申请审核或提交比赛表单。

## 复审补丁：拒绝模型理由中的 Markdown 列表

- [修复前失败证据](evidence/review-list-markers-red.txt)：四类标记各测有、无前导空格。`-`、`+`、`1.` 的六个用例错误返回 `coach=model`；`*` 原已被字符白名单拒绝。
- [校验](src/coach.mjs#L7)仅拒绝句首（跳过前导空白）后接空白的列表标记 `-`、`*`、`+` 或 `数字.`。任一理由违规沿用整批回退：`coach=rules`、`coachFallback=invalid_response`，计划与纯规则结果完全相同，无账号写入。[回归正例](test/coach.test.mjs#L105)确认句中数字、连字符、数字开头和小数开头的正常理由仍可用。
- `npm.cmd run test:all` 退出码 0：47 通过、0 失败、0 跳过；10 个 Chrome 场景全部通过。[进程核查](evidence/cleanup.txt)确认本轮没有新增 Node、Chrome 或 cmd 进程残留。未读取真实凭据，未调用真实上游。

## 独立验收反馈复核

上轮 27 项测试和 9 个浏览器场景覆盖不足，独立验收提出的三项差距均已复现。本轮先更新断言，[改动前 37 项中有 13 项失败](evidence/review-red.txt)。以下是修复与本地复测证据。未做真实账号、真实模型或平台验收。

| 反馈 | 实际修改 | 复测证据 |
| --- | --- | --- |
| 1. 模型未给选择理由 | 模型对每个动作输出 `choice` 和一句 `reason`，严格校验数量、类型、选项、额外字段、纯文本和 160 字符上限。服务端传给页面的 `modelReason` 只用 textContent 显示，与由训练记录计算出的 Training data 分列。建议动作、组次和预期效果由服务端约束。理由不参与写入 | [三条模拟模型理由](evidence/coach-model.png)与[理由缺失时的规则提示](evidence/coach-fallback.png)。测试覆盖 160 字符边界、161 字符、缺项、非字符串、空白、控制字符、标记和 URL，异常时全批回退，页面标明 Rules |
| 2. demo 与 live 形状不同 | 两种 dashboard 均有 `weighted`、`routineCount` 和 `draftId`。demo 动作均为负重，计数与草稿均为 null。两种教练响应都返回 `coach`、`coachFallback`、`plan`、`draftId`。规则项的 `modelReason` 为 null | [字段断言](test/data.test.mjs)逐层核对 dashboard、动作、训练、组、趋势、点、容量、平衡、提案和教练返回键，并覆盖未配置回退 |
| 3. 异常无法定位 | 每个请求生成独立 `X-Request-Id`。诊断到标准错误的字段固定为 `requestId`、`stage`、`category`、`status`，阶段与类别限定枚举。没有会话 ID、原始异常、URL、请求体、头或模型文本。状态码代表失败环节，客户端降级仍可成功返回 | [脱敏断言](test/diagnostics.test.mjs)及[模拟器检查](test/fixture.mjs)覆盖 500、OAuth 换取和刷新、读取、写入、模型 429、超时、格式及理由异常。向测试报错注入随机假令牌、假凭据和标记后核对日志不含这些内容，关联 ID 与响应一致 |

## 部署就绪核查

| 项目 | 本地结果 |
| --- | --- |
| 监听与启动 | `npm start` 直接运行 `node src/start.mjs`，engines 为 Node.js >=22.13.0。分别以默认端口和自定义 PORT 启动实际进程，系统查看监听均为 0.0.0.0 |
| 回调与反向代理 | 本机默认回调不变。模拟公网 HTTPS 域名测试验证授权参数、返回地址、__Host- Cookie、Secure、HttpOnly 和 SameSite=Lax。域名和协议由配置固定，不从任意转发头拼接跳转。HTTP 提示只用于升级或拒绝，混合值拒绝，公网依赖平台终止 TLS 并隔离源服务 |
| 健康检查 | GET 与 HEAD `/healthz` 返回 200，允许探活专用 Host。无需账号、Cookie 和上游请求 |
| 免费平台 | [README 免费部署](README.md#免费部署)列出 Railway 首选与 Render Free 路径、环境变量、域名与回调登记。Railway 关闭 Serverless 时按常驻方式运行，试用受 30 天或 5 美元额度限制。Render 免费层空闲 15 分钟后休眠，唤醒约 1 分钟。重启、休眠回收后需重登。未注册、未上线，未验证具体账户额度、平台路由或真实冷启动 |

## 打开与下一步

在 `E:\T3 PROJECT\漏洞赏金\hevy-labs-backend` 运行以下一条命令。使用 Node.js 22.20.0 原生 HTTP、fetch、crypto 和测试工具，运行时零三方依赖。该方案在现有电脑可直接运行，单进程即可展示。只有浏览器自动验收需要 playwright-core 及本机 Chrome。

```powershell
node --env-file-if-exists=.env src/start.mjs
```

打开 [本地 demo](http://localhost:3000/?mode=demo)。入口默认采用模拟模式，先看 Bench，再点 Volume、Coach 和 Choose exercises。勾选、预览、取消与模拟确认均可在加载完毕后断网执行。集成页面第一次加载需要本地服务。

| 位置 | 作用 |
| --- | --- |
| [src](src/) | 本地入口、OAuth 会话、Hevy 分页、分析、规则和模型、草稿确认 |
| [public](public/) | 独立页面副本、原型样式、趋势和热力图、审批交互、共用请求体构造 |
| [test](test/) | 假上游、后端断言、Chrome 原型与集成验收 |
| [evidence](evidence/) | 失败基线、新鲜测试、启动与退出记录、截图、原型哈希 |
| [空模板](.env.example) · [忽略规则](.gitignore) | 6 个空变量，本地配置与依赖均忽略 |

后续用户只需按 [README](README.md) 在本地复制空模板，填写 **`HEVY_CLIENT_ID`、`HEVY_CLIENT_SECRET`**。核对开发者门户的回调与权限后重启。改回调或指定公网域名时填 `HEVY_REDIRECT_URI`，监听端口为 `PORT`。当前模型配置见 [README](README.md#可选-ai-教练)，默认为 DeepSeek。未创建真实配置，未搜寻凭据。模拟流程已验证，真实联调留到用户另约。

## OAuth 与官方契约核实

依据 2026-12-14 公开的 [Authentication](https://developers.hevy.com/authentication)、[Overview](https://developers.hevy.com/)、[API reference](https://developers.hevy.com/docs)、[OpenAPI JSON](https://developers.hevy.com/openapi.json)、[Rate limits](https://developers.hevy.com/rate-limits) 和 [Terms](https://developers.hevy.com/terms)。官网为前端渲染，本次读取官网实际发布的 Authentication 内容、权限映射和 API reference 使用的 OpenAPI 文件，没有访问账户管理接口。

| 官方 scope 全表 | 授权范围 | 本项目 |
| --- | --- | --- |
| `read-workout` | 读训练及动作历史 | 需要 |
| `modify-workout` | 含前项，可新增、编辑训练 | 不需要 |
| `read-routine` | 读计划和文件夹 | 由下一项包含 |
| `modify-routine` | 含前项，可创建和编辑计划及文件夹 | 需要，应用只新建计划 |
| `read-exercise` | 读动作模板和固定备注 | 需要，只读模板 |
| `modify-exercise` | 含前项，可创建自定义动作并管理备注 | 不需要 |
| `read-body-measurement` | 读身体测量 | 不需要 |
| `modify-body-measurement` | 含前项，可记录和编辑测量 | 不需要 |
| `read-profile` | 读个人资料 | 不需要 |

- 授权范围在建应用时选择。官方说明默认可连接最多 10 个 Hevy 账号。个人 API key 需要 Pro，本应用使用 OAuth。授权端点为 `https://hevy.com/oauth/authorize`，官方示例只传 `client_id`、`redirect_uri` 和随机 `state`。开发回调默认登记 **`http://localhost:3000/oauth/callback`**，无尾斜杠。门户说明允许本机 HTTP。
- 同意后返回 `code` 与 `state`，拒绝为 `error=access_denied`。授权码一次有效、寿命 10 分钟。服务端对 `https://hevy.com/api/token` 提交表单，使用授权码或刷新两类 grant 和客户端凭据。初次响应还带用户信息，本应用不使用头像和用户名。
- 访问令牌为 Bearer，有效期一小时，接口基础地址为 `https://api.hevyapp.com/v1`。每次刷新都会替换仅能使用一次的刷新令牌。实现按返回寿命提前 30 秒刷新，同会话并发共用刷新结果。读请求遇 401 可刷新重试一次，写请求绝不重试。
- 浏览器只有随机会话 Cookie，HttpOnly、SameSite=Lax，HTTPS 下另加 Secure。回调验证会话与一次性 state，成功后更换会话标识，跳回干净 URL。令牌只在服务端内存，最长 8 小时。登出、超时或刷新失败销毁会话。无请求参数、令牌、上游原始报错或模型输入日志。
- API 的 workouts、routines、exercise_templates 分页上限分别是 10、10、100。写入使用 `POST /v1/routines` 和模板 ID，工作组为 normal。成功为 201。403 的 `routine-limit-exceeded` 表示免费账号在 programs 以外最多 4 个计划。拒绝权限、数据错误、429 和结果未知各有独立提示。

**未核实项**包括用户应用实际勾选的 scope、已登记回调、真实授权及刷新响应、真实数据模板覆盖、真实创建与错误响应、账户剩余名额和模型账户可用性。公开说明未确认刷新令牌绝对寿命、独立撤销端点、PKCE 要求、workouts 的稳定时间排序或写入幂等键。程序遵循公开示例，登出只清本地会话，彻底撤权在 Hevy 的 Apps and AI plugins 完成。没有对真实接口试写。

## 规则、数据与用户控制

- 真人数据按上海时区截至当天的最近 84 个日期，连续每 7 天一个窗口。因排序未承诺，读取到末页，过滤窗口外数据并按训练 ID 去重。大账号可能较慢，同会话并发读取合并，切回 demo 或登出会中止分页。只保留动作模板与分析所需字段，计划在页面只展示总数。
- 正常、力竭和递减组各计一次，热身不计，肌群只用主肌群。推拉由上肢主肌群和少量英文动作名推断，排除下肢，非英文或自定义动作可能有误差。只有 weight_reps 正重量的 1–10 次组进入力量趋势。单次按实际，其他按 `kg × (1 + reps / 30)`。W08 与随后四周各周都有合格组才做比较，使用未四舍五入数值及原型容差。缺周留空。
- demo 有 36 次训练，卧推 W08 与 W09–12 最佳均 **99.2 kg**，肩推均 **57.0 kg**，共 2/5 项标红。四周工作组共 112，推拉为 **48/32（60/40）**，上个窗口为 36/28。规则方案与原型相同，卧推 3×5·77.5 kg、划船 4×8·60 kg、肩推 2×6·45 kg。
- 真人提案优先选停滞、训练较少的动作方向以及记录完整的动作，最多 3 项，需 W12 有合格组。每条都有可回查的数据依据、动作、预期效果。模型仅在点击同意后获取去标识的训练汇总，并在减重、维持和减组中选择，逐项返回可展示的简短理由。组次、证据和效果说明由本地受控规则生成。未配置、不可用、超时、拒绝或输出无效均回退。服务商和留存说明在按钮前展示。真实数据发送前仍需核对开发者条款第 5、8 条与模型服务安排。
- Review 只在浏览器生成选中项快照。Keep editing 和 Esc 清空快照。真实确认要求同源 JSON、有效会话和本人草稿，服务端核对勾选顺序、内容和重建的 payload。一旦接收立即锁定。草稿 15 分钟过期，切数据源或换提案即作废。成功或结果未知时，同会话即使重载也阻止相同内容再次写入。明确拒绝后可修正重新审核。会话或进程结束后去重记录清除，跨设备、跨重启和多实例去重需要持久化支持。

## 前端评审与优化

已通读原型 HTML、CSS、JS，并在隔离 Chrome 比对页面和交互。副本保留奶油底、衬线标题、陶土红、印章、证据卡及深色教练卡。以下分级说明实际改法和取舍。

### 必须改 · 已落地

| 评审项 | 具体问题与评委影响 | 集成版处理 |
| --- | --- | --- |
| 数据源与真账号边界 | 原型 CSP 禁止网络，模拟状态及文案写死，切换后容易误读数据或误以为已提交 | 同源白名单加载静态文件和 API。页头、来源、审批按钮及回执区分 Demo 与 My Hevy。连接前说明权限和接收方 |
| 趋势与缺周 | 原实现假定每周都有点，缺少基线会访问空值，缺测也可能被误读成停滞 | 按真实模板动态渲染，缺周断线，少比较周显示 More data needed。无合格重量保留容量，不生成训练建议 |
| 热力图与推拉 | 固定五个肌群和除法不支持新账号、只有腿或只有推的数据 | 按实际肌群展示次数、合计和表格。零分母不显示比值，无分类说明原因。动作名称以文本插入，长名可换行 |
| AI 依据与可信度 | 原教练固定断言两个推举停滞，三条线索和建议没有逐条对应，容易让评委把规则当模型 | 动作名回到趋势，推拉回到容量。每条展示可核对的数字、建议组次和预期效果，明确标注 Rules 或 AI 服务商。换提案后清除勾选，保留不推断病因的提示 |
| 审批与回执 | 原型只在回执后显示模拟 JSON，用户在决定时看不到实际请求，缺少写入中与出错状态 | 确认前展开仅含勾选项的 JSON。默认零选择，先预览，取消零请求。确认时锁按钮并校验草稿，只在成功后显示回执。403、限流、网络未知均显示相应操作 |
| 载入、空账号与错误 | 静态原型没有等待、失败和重试路径，首次连接无数据会中断演示 | 等待时直接进入 demo，失败可重试。空历史明确标为模拟数据。授权拒绝和过期可重连，模型失败继续规则提案 |
| 可维护性 | 内联计算、DOM 和模拟写入相互依赖，易让预览与真实提交分叉 | 分离服务端分析、教练和写入，页面分为结构、样式、图表和交互。浏览器与服务端共用请求体构造，服务端独立重建校验 |

### 值得改 · 低风险项已落地

| 评审项 | 问题和影响 | 改法与验证 |
| --- | --- | --- |
| 第一眼与信息层级 | 原文没有说明观察周期和写入控制，评委可能只看到一张曲线 | 保留 Find the flatline，副标题交代 12 周、4 周和逐项选择。四个页内链接直达目标卡片 |
| e1RM 判读 | 原型横轴未标基准 W08，红点含义需要读细字推断 | 增加 W08 刻度、菱形标记、平台期文字和虚线，表格解释单次、公式、缺周和比较口径 |
| 容量与触控 | 原控件高度为 30px，触摸后不易对照周次。暗色和色觉差异会影响辨认 | 桌面格高 38px，320px 下 40px，推拉条增高。保留明文数字、纹理和数据表。读数可被辅助技术播报，暗色复测 |
| 320px 与桌面 | 原型手机须下滑约 2564px 才到 Review。长动作名、剂量和长 JSON 容易挤占一行 | 桌面保留双栏，窄屏剂量独立一行，审批按钮纵排。提供 Choose exercises 入口。四种宽度均无横向溢出，长名模拟亦通过 |
| 键盘与无障碍 | 原键盘按连续 12 点索引，缺周后焦点可能对不上，长 JSON 不易遍历 | 方向键、Home、End 按存在的点移动，Esc 返回 Review，审批预览可聚焦滚动，错误和回执转移焦点。保留跳过导航、可见焦点、数据表及减少动画偏好 |

### 可选 · 暂未改

| 问题和影响 | 可考虑的改法 | 保留原因 |
| --- | --- | --- |
| 手机纵向滚动较长 | 底部常驻选择栏或将计划移到趋势之前 | 可能遮挡证据、改变先看依据再决定的顺序。当前先用快捷入口，待确认视觉取舍 |
| 英文和 kg 对部分地区不够友好 | 增加语言、磅制及当地周历设置 | 涉及比赛受众和统计口径。本轮保留原型英文与 kg，真人窗口注明上海时区 |
| 复杂自定义动作的推拉归类可能不准 | 用户逐动作修正分类与设备增量 | 需要额外设置与持久化，待真实样本与产品选择。当前明确标注推拉为估算 |
| 辅助技术与跨浏览器表现 | 追加真机 iOS、Android 和读屏器走查 | 本机验证为桌面 Chrome 视口模拟，未声称完成全设备或 WCAG 合规验收 |

### 改前与改后实测

| 测量 | 原型 | 集成版 |
| --- | --- | --- |
| 1440 / 768 / 390 / 320px 页面横向溢出 | 均为 0 | 均为 0 |
| 卧推显示、红菱形、热力格 | 99.2、4、20 | 99.2、4、20 |
| 320px 热力格高度 | 30px | 40px |
| 320px Review 文档位置 | 2564px | 2774px，点首屏快捷入口后位于视口 606px，测试视口高 800px |
| 桌面 1440px Review 文档位置 | 1085px | 1203px |
| 确认前可见 payload | 0 | 默认展开，核对两项后与回执逐字相同 |

集成版为逐项依据、操作区与触控尺寸增加了高度。快捷入口使评委可直接跳转。对照数据来自 [原型基线](evidence/before.txt) 与 [集成实测](evidence/tests.txt)。

- 桌面 [改前 1440](evidence/before-1440.png) · [改后 1440](evidence/after-1440.png)
- 手机 [改前 320](evidence/before-320.png) · [改后 320](evidence/after-320.png)
- 细节 [暗色与纹理](evidence/dark-320.png) · [确认前预览](evidence/preview-320.png) · [模拟回执](evidence/receipt-320.png)

## TDD 与验收记录

1. 先写测试，首次运行 [缺实现模块](evidence/red.txt)。加入最小空接口后 [21 项断言失败](evidence/red-assertions.txt)。实现后 21 项全过。浏览器测试先在未集成时因等待图表超时失败，随后逐项接通。再补过期回调、切换撤销、结果未知、模型减组、分页中止及跨午夜回归测试。
2. 2026-12-14 22:56:20 CST 执行 `npm.cmd run test:all`。以下摘自 [tests.txt](evidence/tests.txt)，关联 ID 为该次服务端随机生成的诊断标识。

```text
✔ OAuth authorization, server exchange, session rotation, replay denial and logout (75.1367ms)
✔ Concurrent pagination coalesces refresh and rotates once on each expiry (88.8447ms)
✔ Invalid model reasons reject the whole response without mixing AI and rule items (59.1608ms)
✔ Model accepts a 160-character plain reason but no unrecognised prescription fields (12.3536ms)
✔ Demo, live and fallback dashboards share top-level, lift, workout, set, trend and plan fields (116.7788ms)
✔ Demo 36 workouts, W08 99.2 kg, W09–12 plateau, 48/32 and 112 primary sets (0.7598ms)
✔ Paged Hevy reads (10/10/100) include oldest in-range sets, exclude older history (14.5267ms)
✔ Platform start, engine, PORT, 0.0.0.0 and canonical public redirect stay independent (9.0338ms)
✔ GET and HEAD healthz accept platform probe hosts without cookies, OAuth, reads or model calls (43.0924ms)
✔ Public proxy uses only configured HTTPS origin, Secure Lax cookies and safe redirects (21.4271ms)
✔ Forwarded headers cannot change the localhost callback, cookie or request ID (6.5241ms)
Captured redacted diagnostic {"requestId":"085285ca-0531-43e3-8997-2aa1b82042be","stage":"model","category":"invalid_reason","status":502}
✔ Correlated diagnostics distinguish model failures without fake tokens, request body or raw errors (154.4105ms)
✔ Unexpected 500 has a fresh server ID and a closed diagnostic schema (16.2957ms)
✔ OAuth exchange, refresh, Hevy read and write errors log only safe stage, category and status (92.9899ms)
Approved 1 exercise. Concurrent + repeat + reload = 1 upstream POST
ℹ tests 37
ℹ pass 37
ℹ fail 0
ℹ skipped 0
Offline demo: 5 lifts, 4 red diamonds, dashed line, 20 cells, 48/32, keyboard, hatch, dark OK
Offline demo: preview 2 selected, cancel + Escape = 0 requests, receipt matches preview, edits clear it
Fake live: review + cancel = 0 requests, double confirm = 1 POST /api/routines = 1 POST /v1/routines, exact selected payload
Fake 403: actionable 4-routine limit, no false receipt, 1 POST
Three fake model reasons displayed separately from training evidence
Fake model unavailable → live rule coach visible and usable
Missing reason → labelled rule fallback, zero model reasons and zero account writes
All 10 browser scenarios finished. Verified browser disconnect and HTTP server close for each.
exit=0
```

3. 页面加载后断网验证 demo，浏览器场景均无页面异常和外部请求。模拟器在内存检查授权表单、令牌轮换和写入内容。取消 0 请求，双击只到达模拟 Hevy 1 次，403 无假回执。模拟模型明确展示与规则回退均有独立页面断言。
4. [双端口启动实测](evidence/startup.txt)如下。

```text
2026-12-14T22:54:59.4789481+08:00 / node src/start.mjs / no real account or credentials
PID 44508 bound 0.0.0.0:3000, GET /healthz 200 {"ok":true}
GET /?mode=demo 200, GET /api/dashboard?mode=demo 200
mode=demo workouts=36 W08=99.2 W09-12=99.2 push=48 pull=32 coach=rules
Startup PID 44508 exited=True
PID 46420 bound 0.0.0.0:43177, GET /healthz 200 {"ok":true}
GET /?mode=demo 200, GET /api/dashboard?mode=demo 200
mode=demo workouts=36 W08=99.2 W09-12=99.2 push=48 pull=32 coach=rules
Startup PID 46420 exited=True
```

## 工作区与进程交接

- 重启本轮检查时后端目录不存在。22:19 CST 收到重复派工通知后复核，后端目录只有本轮创建的配置、锁文件、浏览器测试依赖、两个基线脚本及三份对照证据，src 和 public 为空。交付前再次核对文件清单，未发现重复实现、半成品或冲突文件，未删除其他工作成果。未另开线程、子代理或克隆仓库。
- 原型 HTML 与原型说明的 SHA-256 开工前后逐一相同，见 [original-sha256.txt](evidence/original-sha256.txt)。未修改其他仓库。
- [清理记录](evidence/cleanup.txt)确认本轮第 2 次交付时，两个端口的启动验证进程已退出，全量测试后新增 Chrome / Node 进程为 0。所有浏览器场景逐个核实连接断开及 HTTP 服务关闭。没有本轮自起进程留在后台。
