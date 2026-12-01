# Codex Quota Analyzer

将 Token Monitor 在 Codex 中记录的、可归属到 ChatGPT 模型的等效 API 费用换算为周额度估算，在插件页面查看模型、会话、剩余 Token 预测和每日趋势。Home 小组件显示相同的总览。插件支持简体中文与英文、宿主深浅主题，运行时仅使用浏览器与 Node 内置能力。

## 安装与设置

1. 在 Token Monitor 桌面版 **0.102.0 或更高版本**打开「设置 → 插件 → 已安装 → 更多操作」，选择导入插件文件。
2. 选择 `codex-quota-analyzer-1.3.0.tmplugin`，核对标识 `codex-quota-analyzer` 和版本，选择「信任、安装并启用」。从首次启用选项中选择独立页面、Home 或两者。
3. 在插件详情的原生设置中选择套餐、估值方法、语言与刷新间隔。默认套餐 **ChatGPT Pro $100** 对应网站的 **Pro 5×（prolite）**历史序列，名称沿用来源标签。以站方给出的美元观测值作为基准。首选方法为中位数，可选平均值或最新有效值。自定义美元值大于零时替代所有分母。
4. 默认每 24 小时获取一次，间隔可设 1–168 小时。「刷新」立即尝试联网。允许插件后台运行时，应用打开期间按设定的间隔刷新。关闭后台后，在下次显示插件时检查是否到期。有效期内仅有明确的参考套餐换算依据时显示折算估值，两种依据均缺失时显示空值。
5. 账户较多时在独立页面选择用于对照的账户。只有你能确认该来源的 Codex 记录来自该套餐及同一周额度池时，才勾选页面上的归属确认。确认仅对当前视图有效，切换账户、来源、周窗口或隐藏页面后需重新确认。

## 数据与读数

| 页面上的数字 | 来源及含义 |
|---|---|
| Tokens 与美元费用 | 宿主选定来源中可识别的 ChatGPT 模型用量和目录价。费用为已定价部分的小计，单位 USD。 |
| 周额度估值 | Quota Today 每日发布的社区基准。其周额度美元价值本身已由观测数据拟合，连续日期可能共享底层观测。有效样本数以有值的日期计。 |
| 估算消耗 | 等效费用 ÷ 周额度美元价值 × 100。模型名和套餐均匹配时优先使用独立观测。有明确换算口径时，同时计算参考套餐折算情景。 |
| 官方已用 | 宿主从 Codex OAuth 或 RPC 取得的普通周窗口读数。仅在「自上次重置以来」显示。本日视图的分母仍是周额度。 |
| 差额 | 官方已用减去插件估算，单位为百分点。只在确认账户及额度池、范围可对照且宿主时区已知时显示。差额同时包含换算误差、覆盖差异和未匹配用量，无法据此判定网页或其他设备用量。 |

**估值交叉比对。** 区间的两个端点分别按所选套餐观测值和同日参考套餐折算值计算，保留两者差异。两种方法使用同一上游数据，区间不具有置信区间或实际扣额上下界的含义。仅识别站方明确发布的换算口径，例如 Pro 20× 参考值除以 4 可得到 Pro 5× 情景。它是站方建模假设。参考套餐有同名模型观测时，优先比较该模型有值且口径一致的日期。独立周额度、会话和汇总沿用同一额度池确认规则；模型费用不随额度情景改变。自定义额度只产生一个结果。估算列按所选套餐基准排序。

2026-11-26 UTC 跨越 GPT-6.2 Astra / Sol 计量调整。套餐近似和受影响模型优先使用之后的有效日期，过渡日略去。只有较早数据时，保留同一政策内的历史情景并标注。独立测量中，TokenOps 公开过 Pro $100 上 GPT-6 Astra 与 GPT-6.1 Sol 的不同结果；Codex Quota Observatory 区分单一 Pro 20× 账户的观测、模拟和未验证样本。这些记录用于核对适用范围。运行时只拉取 Quota Today 的公开数据。[计量调整公告](https://x.com/thsottiaux/status/2125784147889393806) · [TokenOps 的 Pro $100 测量](https://www.promptster.ai/blog/what-a-100-dollar-ai-coding-plan-is-worth) · [Codex Quota Observatory](https://codex-quota.manetli.com/)

**统计周期。** 页面与 Home 都可选择「自上次重置以来」或「本日用量」。前者使用账户的普通周额度窗口。宿主只公开当前快照；如果插件在同一来源和账户下观测到已用额度从正值变为零，取首次回满读数作为起点。若两次观测之间有明确的周窗口起点，则采用该起点。缺少回满观测时，按下次重置时间和周窗口长度回推。起点用「≈」标记，悬停可查看依据。无法确定起点时，该周期显示空值。本日从宿主来源时区的当日零点开始，覆盖跨日会话的今日切片。若来源缺少时区，使用本机时区。

重置日按时刻截断，无法拆分的跨重置会话略去。跨日会话在周期内只计一次。历史趋势按所选范围显示，无法精确分日的用量留空；每个模型的预测根据该范围内的输入输出和缓存率，以及本周剩余额度换算。上次刷新取用量、官方额度和第三方估值最近的成功更新时间。悬停「周等效额度」可查看套餐、来源与样本覆盖。插件只在渲染进程内保留每个账户最近一次额度读数和回满标记，隐藏全部页面、切换来源或发生隐私重置后清除。

**多设备。** 插件读取宿主当前来源的汇总。Hub、iCloud 模式中的本日数据可以包含多台设备。同步上传省略远端全时段会话，月度明细也可能按上传预算截断；插件在全时段明细不足时补读本月会话，按宿主会话 ID 去重。对于跨入今日的会话，若同一快照的今日切片可逐模型核对，就从今日汇总扣除已经计入的切片，只补其余用量。对重置后已结束的完整日期，如果同一快照中的客户端历史只有 Codex 用量，且所有模型的 Tokens 与已知费用均与客户端合计对齐，可以用该日的合格模型汇总替代已覆盖的会话小计。客户端混用、费用缺失、提供商冲突或与已计入的跨日会话重叠时，保留可归属会话小计。多设备使用不同采集时区时，按宿主保存的日期归桶可能影响周期边缘。展开页面下方的数据来源可查看覆盖情况。官方额度与估算的差异无法单独识别网页版用量。

**模型范围。** 插件结合 Codex 客户端、模型标识和宿主可用的提供商信息筛选。匹配 GPT、o 系列和 Codex 模型命名，支持带版本、日期、Astra 或 Sol 等后缀的标识，以及 `openai/` 和 `openai-codex/` 等第一方前缀。DeepSeek、GLM、Kimi、Claude、GPT-OSS 和带第三方路由前缀的标识（例如 `auto/gpt-6.2-astra`）均排除。宿主的全局模型表仅提供显示名称。即使记录写着 OpenAI 提供商，第三方模型名称仍会被排除。若会话报告第三方提供商，但只有独立的模型与提供商汇总、无法对应到具体模型，插件保守略去该会话。宿主仅保留原始 GPT 名称且缺少可区分的提供商时，无法识别同名代理或区分订阅与 API Key。

**模型与会话。** 混合使用 GPT 与第三方模型时，会话行仅显示可归属模型的 Tokens、费用及额度估算。所有模型明细都缺失时，保留空值。模型表中的等效费用是此周期已记录的美元消耗，等效额度是该模型 100% 周额度对应的美元估值。输入列包含缓存输入。宽窗口点击表头排序。窄窗口按模型分组展示全部七项，使用排序菜单和方向按钮。会话标题遵循宿主隐私选项。总览默认按已识别的费用小计与套餐估值换算。多个模型仅在同一额度池得到确认且明细可与小计核对时加总分模型百分比。

**费用与预测。** 两端都用未缓存输入、缓存输入和输出分别计价。宿主 Codex 分类中的推理属于输出，宿主的 inputTokens 是未缓存输入，插件的输入列合并未缓存输入、缓存读取和写入。缓存命中率以缓存读取除以全部输入。只有模型组件覆盖完整并与模型 Tokens 核对相符时才显示完整分类和缓存率。分模型推理计数、逐请求速度模式、精确费率版本及用户自定义价格标记均未由本版插件 API 提供。宿主已知费用与第三方估值在类别定义上可比，但无法逐笔验证同价。自定义价格、Standard/Fast/Ultrafast 差异或单独计费工具均可能改变结果。缺价时展示已知小计并抑制依赖完整价格的换算。

对每个模型，剩余 Tokens ＝ 剩余额度比例 × 该模型适用的周额度美元价值 ÷ 观测到的每 Token 成本。观测成本包含该模型实际的缓存及输入输出组合。预测优先使用已选且套餐相符的账户官方剩余比例；仅有有效周期及消耗估算时，给出基于已记录用量的情景预测。每一行都假设剩余额度全部供该模型使用。每日趋势使用日期当时向前七个自然日的可比较基准，也展示当日原始估值。未知值显示为「—」。

## 外部来源与隐私

公开首页的结构化页面数据含 `days[].date/plans/models/provenance`、`sourceDay`、`syncedAt`。站点分享接口 `/api/share` 只有部分序列；回退时只采纳其 `sourceDay` 当天的套餐值。分享卡日期、曲线插值及“7 days ago”比较端点均不会增加样本。按 UTC 自然日去重，默认取截至今天的最近七日，保留连续且相同的 schema、套餐/模型估算口径、归一化规则及参考单位。2026-10-29 Pro 套餐变化的过渡日与此前观测不进入后续政策窗口。来源的底层滚动拟合可能滞后，插件无法拆开站方未披露的成分。[Quota Today](https://codexquota.today/) · [公开分享数据](https://codexquota.today/api/share) · [OpenAI 套餐变更记录](https://help.openai.com/en/articles/6825453-chatgpt-release-notes)

后台仅向固定的 Quota Today 地址发起匿名 GET，拒绝重定向。插件私有目录中的 `observations-v1.json` 保存最近最多 45 个公开观测日。断网后优先使用同一七日窗口内的已缓存数据。如果缓存已早于整个窗口，会在周等效额度的提示中标明历史估值。会话、账户及用量数据在渲染进程内处理，只取自正式的查询与订阅接口。用户设置由宿主管理。[插件数据 API](https://github.com/Javis603/token-monitor/blob/main/docs/plugins/author-data-settings.md) · [字段与采集边界](https://github.com/Javis603/token-monitor/blob/main/docs/plugins/author-data-resources.md)

## Development and installation (English)

Import the `.tmplugin` file in **Settings → Plugins → Installed → More actions**. Trust and enable the package, then select **Main app page**, **Home**, or both. The native plugin settings control the benchmark plan, statistic, custom weekly USD, refresh interval and language. The default is Pro $100 with a seven-calendar-day median. The page separates measured tokens, host catalog USD, third-party benchmarks, estimated consumption and OpenAI's reported weekly percentage. Select a benchmark with source observations or enter your own denominator. A difference may reflect both missing records and estimation error. A second scenario uses the publisher’s explicit reference-plan normalization, preferring the exact model ID on comparable observation dates. Both endpoints share an upstream source. Where the only available benchmark predates the Nov 26 metering change, affected estimates are marked historical. Forecasts use the observed cost per token for each model at its measured input/output and cache mix.

Choose **Since last reset** or **Today** on either surface. The weekly start uses an observed return to full or the boundary inferred from the current weekly reset deadline. An unknown reset leaves that period empty. Today follows the source time zone. Both modes express usage as a percentage of the weekly allowance.

Only recognizable ChatGPT model usage in the Codex client contributes to estimates, sessions, forecasts and daily trends. Third-party model IDs and routed aliases are excluded. If a session's provider evidence conflicts with its model IDs, its unattributable usage is omitted. Client-only positive history cannot establish ChatGPT spend. A proxy exposing the same bare model ID as OpenAI may be indistinguishable from subscription use.

The plugin targets experimental `tmApi: 1`. Development reference: desktop 0.102.0, upstream main revision `30cb21d198e4e0125e3acca649e656639c9601a6`. Use Node 22.15+ for the package tool; no npm install is needed in the plugin directory. From the plugin source directory with a Token Monitor checkout and its development dependencies:

```sh
node --test tests/*.test.*
node "$TOKEN_MONITOR_ROOT/scripts/build-plugin-package.js" "$PWD" /tmp/codex-quota-analyzer.tmplugin
env -u ELECTRON_RUN_AS_NODE "$TOKEN_MONITOR_ROOT/node_modules/.bin/electron" tests/runtime.cjs /tmp/codex-quota-analyzer.tmplugin
```

Set `TOKEN_MONITOR_ROOT` to the absolute host checkout path. The packager requires a new output filename. The runtime check uses a disposable profile and synthetic usage. Native import, rendering and theme checks target macOS Electron. Windows and Linux desktop execution have not been verified. [Official plugin quickstart](https://javis-ai.com/token-monitor/docs/plugin-quickstart.html?lang=zh-CN)

