// 能力入口、数据开关与审批说明；保存和实际运行分别展示。
window.__ModuleLoader__.load({
  id: "dsh-prompt-easymanager",
  chunk: "client.editor.capabilities.js",
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    var react = require("react");

    function create(api) {
      var Tag = api.ui.Tag;
      var Button = api.ui.Button;
      var ActionButton = api.ui.ActionButton;
      var Switch = api.ui.Switch;
      var Selector = api.ui.PresetSelector;
      var h = react.createElement;
      var routes = api.routes || {};
      var retained = api.drafts && api.drafts.read("capabilities");
      if (retained && (!retained.draft || typeof retained.draft !== "object" || Array.isArray(retained.draft) || (retained.revision !== null && typeof retained.revision !== "string") || (retained.sessionId != null && typeof retained.sessionId !== "string"))) retained = null;
      var unloadHandler = null;

      function installStyles() {
        if (typeof document === "undefined" || !document.head) return;
        var style = document.getElementById("dpe-runtime-style") || document.createElement("style");
        style.id = "dpe-runtime-style";
        style.textContent = `
          .dpe-runtime{display:flex;flex-direction:column;gap:0;font-size:13px;line-height:1.6;min-width:0;container-type:inline-size;container-name:dpe-runtime}
          .dpe-runtime>.dpe-page-block:first-child{border-top:0;padding-top:0}
          .dpe-runtime-status{margin:-6px 0 14px;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}
          .dpe-runtime-heading{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:12px}
          .dpe-runtime-heading h3{margin:0}
          .dpe-runtime-note{font-size:12px;line-height:1.6;color:var(--dsw-alias-label-tertiary);overflow-wrap:anywhere}
          .dpe-runtime-entry{display:grid;grid-template-columns:minmax(0,1fr) auto 40px;align-items:center;gap:8px 16px;padding:12px 0;border-top:1px solid var(--dsw-alias-border-l2)}
          .dpe-runtime-entry:first-child{border-top:0}
          .dpe-runtime-entry-title{font-weight:500;margin-bottom:2px}
          .dpe-runtime-entry .dpe-runtime-note{margin-top:4px}
          .dpe-runtime-option{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:16px;align-items:center;padding:12px 0;border-bottom:1px solid var(--dsw-alias-border-l2)}
          .dpe-runtime-option.is-inactive{opacity:.58}
          .dpe-runtime-option-label{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:2px}
          .dpe-runtime-settings-section{margin:0;padding:16px 0;border:0;border-bottom:1px solid var(--dsw-alias-border-l2);min-width:0}
          .dpe-runtime-settings-section>summary{min-height:24px}
          .dpe-runtime-settings-section>.dpe-runtime-section-body{padding-top:12px}
          .dpe-runtime-inset{margin-left:4px;padding-left:16px}
          .dpe-runtime-inset>section>h4{margin:0 0 8px}
          .dpe-runtime-subdetails>summary{padding:8px 0;min-height:24px}
          .dpe-runtime-subdetails>.dpe-runtime-section-body{padding:8px 0 8px 16px}
          .dpe-runtime-compatibility{display:flex;flex-direction:column;gap:16px}
          .dpe-runtime-compatibility h4{font-size:13px;font-weight:500}
          .dpe-runtime-inventory{width:100%;border-collapse:collapse;font-size:12px;text-align:left}
          .dpe-runtime-inventory th{font-weight:400;color:var(--dsw-alias-label-tertiary);padding:4px 12px 8px 0}
          .dpe-runtime-inventory td{padding:8px 12px 8px 0;vertical-align:top;overflow-wrap:anywhere}
          .dpe-runtime-inventory th:last-child,.dpe-runtime-inventory td:last-child{padding-right:0}
          .dpe-runtime-inventory td:nth-child(2){white-space:nowrap}
          .dpe-runtime-inventory td:last-child{color:var(--dsw-alias-label-tertiary)}
          @container dpe-runtime (max-width:480px){.dpe-runtime-inset{margin-left:0;padding-left:12px}}
          .dpe-runtime-option>input{max-width:88px}
          .dpe-runtime-select{font:inherit;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-background-l2,#242424);border:1px solid var(--dsw-alias-border-l2);border-radius:8px;padding:6px 10px;min-width:120px;max-width:100%}
          .dpe-runtime-exempt-list{display:flex;flex-direction:column;gap:4px;max-height:264px;overflow-y:auto;overscroll-behavior:contain}
          .dpe-runtime-exempt-row{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:36px;min-width:0;padding:4px 0}
          .dpe-runtime-exempt-select{width:min(100%,360px);margin-bottom:12px}
          .dpe-runtime-exempt-row>*{min-width:0;max-width:100%;overflow-wrap:anywhere}
          .dpe-runtime-entry+.dpe-runtime-note{margin-bottom:16px}
          .dpe-runtime-actions{display:flex;justify-content:flex-end;flex-wrap:wrap;gap:8px;margin-top:20px}
          .dpe-runtime-alert{font-size:12px;line-height:1.7;color:var(--dsw-alias-state-danger-primary);overflow-wrap:anywhere}
          .dpe-runtime-feedback{margin:0 0 12px}
          .dpe-runtime-details>summary{cursor:pointer;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;list-style:none}
          .dpe-runtime-details>summary::-webkit-details-marker{display:none}
          .dpe-runtime-details>summary>span:first-child{font-weight:500}
          .dpe-runtime-details>summary::after{content:'＋';color:var(--dsw-alias-label-tertiary)}
          .dpe-runtime-details[open]>summary::after{content:'−'}
          .dpe-runtime-details>summary .dpe-runtime-note{margin-left:auto;font-weight:400}
          .dpe-runtime-diagnostics{display:flex;flex-direction:column;gap:20px;margin-top:20px}
          .dpe-runtime-diagnostics h4{font-size:13px;margin:0 0 12px;font-weight:600}
          .dpe-runtime-diagnostic{display:flex;flex-direction:column;align-items:flex-start;gap:6px;margin-top:12px;min-width:0}
          .dpe-runtime-session{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:12px}
          .dpe-runtime-session>div{flex:1 1 200px;min-width:0}
          .dpe-runtime-context{margin-top:12px}
          .dpe-runtime-context>div{margin-top:10px}
          .dpe-runtime-facts{display:grid;grid-template-columns:max-content minmax(0,1fr);gap:6px 20px;margin:0;font-size:12px;line-height:1.6}
          .dpe-runtime-facts dt{color:var(--dsw-alias-label-tertiary)}
          .dpe-runtime-facts dd{margin:0;overflow-wrap:anywhere}
          .dpe-runtime-metrics{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px 16px;margin:12px 0;font-size:12px}
          .dpe-runtime-metrics>div{display:flex;gap:8px;justify-content:space-between;min-width:0}
          .dpe-runtime-metrics dt{color:var(--dsw-alias-label-tertiary)}
          .dpe-runtime-metrics dd{margin:0;font-variant-numeric:tabular-nums}
          .dpe-runtime pre{max-height:240px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;min-width:0}
          @container dpe-runtime (max-width:640px){.dpe-runtime-metrics{grid-template-columns:repeat(2,minmax(0,1fr))}}
        `;
        if (!style.parentNode) document.head.appendChild(style);
      }

      function fetchJson(url, body, allowUnavailablePlan) {
        if (typeof fetch !== "function") return Promise.reject(new Error("无法请求状态"));
        var options = { headers: { accept: "application/json" } };
        if (body !== undefined) { options.method = "POST"; options.headers["content-type"] = "application/json"; options.body = JSON.stringify(body); }
        return fetch(url, options).then(function (r) {
          return r.json().then(function (body) {
            if (!r.ok || body.error || (body.ok === false && !allowUnavailablePlan)) { var error = new Error(body.error || body.reason || ("HTTP " + r.status)); error.body = body; throw error; }
            return body;
          });
        });
      }

      function rowLine(row, control, busy, onEntry, primary, draftEnabled) {
        var status = row.displayStatus || (row.status === "failed" ? "failed" : row.present ? "active" : "unknown");
        var last = control && control.lastChange;
        var waiting = last && !last.superseded && last.application === "restart-required" && !last.runtimeMatches;
        if (waiting) status = "restart-required";
        var labels = { failed: "加载失败", active: "已运行", disabled: "已关闭", "restart-required": "等待加载或重启", conflict: "功能冲突", "config-required": "配置不满足", unknown: "未加载，配置状态未知" };
        var tone = status === "failed" ? "danger" : status === "active" ? "success" : ["restart-required", "conflict", "config-required"].indexOf(status) >= 0 ? "warning" : "neutral";
        var names = { "dsh-prompt-easymanager": "提示词管理", "dsh-prompt-easymanager-capabilities": "行为增强", "dsh-prompt-easymanager-strong": "强模式" };
        var name = names[row.id] || row.id;
        var enabled = waiting ? last.enabled : row.configuration && row.configuration.enabled === true;
        if (typeof draftEnabled === "boolean") enabled = draftEnabled;
        var result = last && (last.superseded ? "之后配置已变化，请以当前配置和加载状态为准" : ({ applied: "宿主已处理，请核对加载状态", "restart-required": last.runtimeMatches ? "配置和加载状态已核对" : "配置已保存，等待重启", overridden: "被其他配置覆盖", failed: last.changed === true ? "文件已变化，保存或加载未完成" : "操作失败", cancelled: "操作已取消", unknown: "结果未知" }[last.application] || "结果未知"));
        return h("div", { key: row.id, className: "dpe-runtime-entry" }, [
          h("div", { key: "body" }, [
            h("div", { key: "name", className: "dpe-runtime-entry-title" }, primary ? "启用行为增强" : name),
            !primary || ["active", "disabled"].indexOf(status) < 0 ? h("div", { key: "config", className: "dpe-runtime-note" }, "配置：" + (row.configuration && row.configuration.enabled === true ? "开启" : row.configuration && row.configuration.enabled === false ? "关闭" : "未知") + " · 进程：" + (row.present ? "已加载" : row.status === "failed" ? "加载失败" : "未加载")) : null,
            row.error ? h("div", { key: "error", className: "dpe-runtime-alert", role: "alert" }, row.error) : null,
            control && !control.editable ? h("div", { key: "readonly", className: "dpe-runtime-note" }, control.reason) : null,
            last && (last.superseded || last.application !== "applied" || last.error) ? h("div", { key: "last", className: last.application === "failed" ? "dpe-runtime-alert" : "dpe-runtime-note", role: last.application === "failed" ? "alert" : "status" }, (last.enabled ? "开启" : "关闭") + "：" + result + (last.error ? "；" + last.error : "")) : null,
          ]),
          h(Tag, { key: "status", tone: tone }, labels[status] || "状态未知"),
          control ? h(Switch, { key: "switch", label: name + "入口", checked: enabled, disabled: busy || !control.editable,
            onChange: function () { onEntry(row.id, !enabled); } }) : h("span", { key: "fixed", className: "dpe-runtime-note" }, ""),
        ]);
      }

      function renderControls(props) {
        var working = Object.assign({}, props.data.capabilities || {}, props.draft);
        var hasDraft = Object.keys(props.draft).length > 0;
        var behavior = (props.data.rows || []).find(function (row) { return row.id === "dsh-prompt-easymanager-capabilities"; });
        var behaviorEnabled = props.draft.entryEnabled !== undefined
          ? props.draft.entryEnabled === true
          : !!(behavior && behavior.configuration && behavior.configuration.enabled === true);
        var defaults = behavior && behavior.configuration && behavior.configuration.guardDefaults;
        var retry = working.guard && working.guard.retryMax != null ? working.guard.retryMax : "default";
        var invalidRetry = retry !== "default" && (!Number.isInteger(Number(retry)) || Number(retry) < 0 || Number(retry) > 5);
        var sessions = props.data.sessions || [];
        var exempt = working.exemptSessions || [];
        var sessionOptions = sessions.concat(exempt.filter(function (id) { return !sessions.some(function (item) { return item.id === id; }); }).map(function (id) { return { id: id, name: "已关闭的对话", closed: true }; }));
        var availableSessions = sessions.filter(function (item) { return exempt.indexOf(item.id) < 0; });
        function sessionName(item) {
          var duplicate = sessionOptions.filter(function (one) { return one.name === item.name; }).length > 1;
          return item.name + (duplicate || item.closed ? " · " + item.id.replace(/^session-/, "").slice(0, 8) : "");
        }
        function toggle(key, label, help, compatibility) {
          var support = props.data.support && props.data.support[key];
          var unsupported = !!(support && support.supported === false);
          if (unsupported !== !!compatibility) return null;
          var feature = (behavior && behavior.features || []).find(function (item) { return item.id === ({ approvalGrant: "approval", toolText: "tool-text", contextPolicy: "context-policy" }[key]); });
          var issue = feature && ["conflict", "unavailable", "unknown"].indexOf(feature.status) >= 0;
          var featureInactive = feature && feature.status === "unavailable" && !behavior.present;
          var inactive = !behaviorEnabled;
          var helpText = unsupported ? support.reason : featureInactive ? help : issue ? feature.reason : help;
          return h("div", { key: key, className: "dpe-runtime-option" }, [
            h("div", { key: "text" }, [
              h("div", { key: "title", className: "dpe-runtime-option-label" }, [
                h("span", { key: "label" }, label),
                unsupported ? h(Tag, { key: "support", tone: "neutral" }, "不支持") : issue && !featureInactive ? h(Tag, { key: "issue", tone: feature.status === "unknown" ? "neutral" : "warning" }, feature.status === "conflict" ? "存在冲突" : "待核对") : null,
              ]),
              h("div", { key: "help", className: "dpe-runtime-note" }, helpText),
            ]),
            unsupported ? (working[key] === true ? h(ActionButton, { key: "clear", variant: "outline", disabled: props.busy, onClick: function () { var patch = {}; patch[key] = false; props.change(patch); } }, "关闭旧设置") : null)
              : h(Switch, { key: "switch", label: label, checked: working[key] === true, disabled: props.busy,
                onChange: function () { var patch = {}; patch[key] = working[key] !== true; props.change(patch); } }),
          ]);
        }
        return h("section", { key: "controls", className: "dpe-page-block" }, [
          h("div", { key: "heading", className: "dpe-runtime-heading" }, [h("h3", { key: "title" }, "功能设置"), h("span", { key: "state", className: "dpe-runtime-note", role: "status" }, hasDraft ? "有未保存修改" : !behaviorEnabled ? "未运行 · 显示保存值" : null)]),
          toggle("approvalGrant", "自动处理工具审批", "遵循会话审批策略。"),
          toggle("toolText", "调整工具描述中的审批话术", "新版 DSH 保留注册表中的工具说明；该能力仅支持旧版。"),
          toggle("contextPolicy", "审批上下文说明", "按会话实际策略生成，不修改历史消息。"),
          h("div", { key: "limit", className: "dpe-runtime-option" }, [
            h("div", { key: "text" }, [
              h("label", { key: "label", htmlFor: "dpe-runtime-retry" }, "自动继续尝试次数"),
              h("div", { key: "hint", className: invalidRetry ? "dpe-runtime-alert" : "dpe-runtime-note", role: invalidRetry ? "alert" : undefined }, invalidRetry ? "请选择关闭或 1–5 次。" : defaults && defaults.enabled === false ? "入口配置禁用了续跑，选择次数不会启用它。" : "检测到拒答后，每回合最多继续尝试的次数。"),
            ]),
            h("select", { key: "input", id: "dpe-runtime-retry", className: "dpe-runtime-select", value: retry, disabled: props.busy, "aria-label": "自动继续尝试次数",
              onChange: function (event) { props.change({ guard: event.target.value === "default" ? null : { retryMax: Number(event.target.value) } }); } }, [
              h("option", { key: "default", value: "default" }, defaults && defaults.retryMax != null ? "跟随配置（默认" + (defaults.retryMax === 0 ? "关闭" : " " + defaults.retryMax + " 次") + "）" : "跟随配置"),
              [0, 1, 2, 3, 4, 5].map(function (n) { return h("option", { key: n, value: n }, n === 0 ? "关闭" : "固定 " + n + " 次"); }),
              invalidRetry ? h("option", { key: "invalid", value: retry }, "无效次数，请重新选择") : null,
            ]),
          ]),
          h("details", { key: "advanced", className: "dpe-runtime-details dpe-runtime-settings-section" }, [
            h("summary", { key: "title" }, h("span", { key: "label" }, "关闭会话增强")),
            h("div", { key: "body", className: "dpe-runtime-section-body" }, [
              !sessions.length ? h("div", { key: "empty", className: "dpe-runtime-note" }, "先打开要设置的对话，再点「刷新状态」。") : null,
              availableSessions.length ? h("div", { key: "add", className: "dpe-runtime-exempt-select" }, h(Selector, { label: "选择对话", "aria-label": "选择关闭增强的对话", title: "选择要关闭增强的对话", icon: false, open: props.exemptMenu[0], onOpenChange: props.exemptMenu[1], selectedId: "", disabled: props.busy, portal: true, closeOnSelect: true,
                items: availableSessions.map(function (item) { return { id: item.id, label: sessionName(item) }; }),
                onSelect: function (id) {
                  props.exemptMenu[1](false);
                  if (!props.busy && availableSessions.some(function (item) { return item.id === id; })) props.change({ exemptSessions: exempt.concat([id]) });
                } })) : null,
              h("div", { key: "list", className: "dpe-runtime-exempt-list", role: "group", "aria-label": "关闭增强的对话" }, sessionOptions.filter(function (item) { return exempt.indexOf(item.id) >= 0; }).map(function (item) {
                return h("div", { key: item.id, className: "dpe-runtime-exempt-row", title: item.id }, [
                  h("span", { key: "name" }, sessionName(item)),
                  h(ActionButton, { key: "remove", variant: "ghost", disabled: props.busy, "aria-label": "移除 " + sessionName(item), onClick: function () {
                    if (!props.busy) props.change({ exemptSessions: exempt.filter(function (id) { return id !== item.id; }) });
                  } }, "移除"),
                ]);
              })),
            ]),
          ]),
          h("details", { key: "diagnostics", className: "dpe-runtime-details dpe-runtime-settings-section" }, [
            h("summary", { key: "title" }, h("span", { key: "label" }, "会话诊断")),
            h("div", { key: "body", className: "dpe-runtime-section-body" }, h("div", { className: "dpe-runtime-inset" }, [
              props.diagnostics,
              props.sessionDetails,
            ])),
          ]),
          h("details", { key: "compatibility", className: "dpe-runtime-details dpe-runtime-settings-section" }, [
            h("summary", { key: "title" }, h("span", { key: "label" }, "兼容性详情")),
            h("div", { key: "body", className: "dpe-runtime-section-body" }, h("div", { className: "dpe-runtime-inset dpe-runtime-compatibility" }, [
              props.inventory,
              props.compatibilityDetails,
              props.legacy,
            ])),
          ]),
          h("div", { key: "save", className: "dpe-runtime-actions" }, [
            h(ActionButton, { key: "save", variant: "primary", disabled: props.busy || !hasDraft || invalidRetry, onClick: props.save }, "保存"),
            h(ActionButton, { key: "cancel", variant: "outline", disabled: props.busy || !hasDraft, onClick: props.cancel }, "取消"),
          ]),
        ]);
      }

      function guardDetails(report) {
        if (!report) return null;
        var last = report.last;
        var match = last && last.match >= 0 ? last.match : report.lastMatch;
        var mode = last && last.mode || report.lastMode;
        var outcomes = { matched: "已匹配", queued: "已提交，等待响应", "submission-failed": "续跑提交失败", "limit-reached": "已达上限", "response-observed": "已观察到后续文本（未匹配拒答）", skipped: "本次未续跑" };
        var counters = report.counters || {};
        return h("section", { key: "guard" }, [
          h("h4", { key: "title" }, "续跑诊断"),
          h("div", { key: "state", className: "dpe-runtime-note" }, report.reason || (report.status === "ready" ? "监听已挂载，尚未发生判断。" : "当前回合已续跑 " + report.hits + " 次")),
          last ? h("div", { key: "last", className: "dpe-runtime-note" }, last.reasonLabel + " · " + (outcomes[last.outcome] || "待核对") + (mode ? " · 最近匹配任务：" + ({ discuss: "讨论", plan: "方案", execute: "实施" }[mode] || "未知") : "") + (match >= 0 ? " · 最近匹配规则 #" + match : "") + " · " + last.at) : null,
          last && last.lastSubmission ? h("div", { key: "submission", className: "dpe-runtime-note" }, "最近续跑提交：" + last.lastSubmission.method + " · " + (last.lastSubmission.result === "failed" ? "失败" : "已提交") + " · " + last.lastSubmission.at) : null,
          report.counters ? h("dl", { key: "counts", className: "dpe-runtime-metrics", "aria-label": "本进程续跑统计" }, [["checks", "判断"], ["matches", "匹配"], ["queued", "已提交"], ["failures", "提交失败"], ["limitChecks", "达到上限"], ["exemptChecks", "会话豁免"]].map(function (item) { return h("div", { key: item[0] }, [h("dt", { key: "name" }, item[1]), h("dd", { key: "count" }, counters[item[0]] || 0)]); })) : null,
          report.note ? h("div", { key: "note", className: "dpe-runtime-note" }, report.note) : null,
        ]);
      }

      function facts(items) {
        return h("dl", { className: "dpe-runtime-facts" }, items.filter(function (item) { return item[1] != null && item[1] !== ""; }).map(function (item) {
          return [h("dt", { key: item[0] + "-label" }, item[0]), h("dd", { key: item[0] + "-value" }, item[1])];
        }));
      }

      function updateDetails(update) {
        var delivery = { "in-history": "模型声明支持系统消息", reminder: "提醒消息（按适配器规则）", "not-declared": "模型未声明，传递方式待核对", unknown: "尚未确认" };
        return h("section", { key: "system-update" }, [
          h("h4", { key: "title" }, "提示词更新"),
          facts([["后续更新", delivery[update.mode] || "尚未确认"], ["应用时间", "保存并应用后，从下一次请求使用"], ["历史消息", "保留，不改写"], ["遵循效果", "未验证"], ["模型", update.provider ? update.provider + " / " + update.model : null]]),
          update.source ? h("details", { key: "source", className: "dpe-runtime-details dpe-runtime-subdetails" }, [
            h("summary", { key: "title" }, "查询来源"),
            h("div", { key: "body", className: "dpe-runtime-section-body dpe-runtime-note" }, update.source),
          ]) : null,
        ]);
      }

      function contextDetails(props) {
        var context = props.data.context || {};
        var labels = { managed: "已按实际策略生成", native: "宿主原文", blocked: "暂不处理", "not-applied": "宿主未保留生成结果", absent: "当前模式未提供", unavailable: "暂不可读", unsupported: "当前宿主不支持" };
        function body(text, title) { return text ? h("div", { key: title }, [h("div", { key: "title", className: "dpe-runtime-note" }, title), h("pre", { key: "body", style: api.style.PRE }, text)]) : null; }
        return h("section", { key: "context" }, [
          h("h4", { key: "title" }, "审批说明"),
          facts([["处理状态", labels[context.status] || "待核对"], ["审批策略", context.policy], ["工具描述", context.toolText ? context.toolText.effective ? "已调整" : context.toolText.eligible ? "待核对" : context.toolText.configured ? "未生效" : "未配置" : null]]),
          context.reason || context.source || context.toolText && context.toolText.reason ? h("details", { key: "basis", className: "dpe-runtime-details dpe-runtime-subdetails" }, [
            h("summary", { key: "title" }, "诊断依据"),
            h("div", { key: "body", className: "dpe-runtime-section-body" }, facts([["原因", context.reason], ["来源", context.source], ["工具描述", context.toolText && context.toolText.reason]])),
          ]) : null,
          context.original || context.effective ? h("details", { key: "bodies", className: "dpe-runtime-details dpe-runtime-context" }, [
            h("summary", { key: "title" }, context.original === context.effective ? "查看审批说明（与原生一致）" : "对比审批说明"),
            context.original === context.effective ? body(context.original, "当前说明") : h("div", { key: "comparison", className: "dpe-page-grid" }, [body(context.original, "宿主原文"), body(context.effective, "实际装配")]),
          ]) : null,
        ]);
      }

      function CapabilitiesBlock(props) {
        react.useEffect(installStyles, []);
        props = props || {};
        var st = react.useState(retained ? retained.data : null);
        var data = st[0];
        var setData = st[1];
        var bst = react.useState(false);
        var busy = bst[0];
        var setBusy = bst[1];
        var est = react.useState(retained ? retained.err : null);
        var err = est[0];
        var setErr = est[1];

        var draftState = react.useState(retained ? retained.draft : {});
        var draft = draftState[0] || {};
        var setDraft = draftState[1];
        var messageState = react.useState("");
        var message = messageState[0];
        var setMessage = messageState[1];
        var sessionState = react.useState(retained ? retained.sessionId : "");
        var sessionId = sessionState[0] || "";
        var setSessionId = sessionState[1];
        var sessionMenu = react.useState(false);
        var exemptMenu = react.useState(false);
        var patchState = react.useState(null), patchIntent = patchState[0], setPatchIntent = patchState[1];
        var mounted = react.useRef(true);
        var lock = react.useRef(false);
        var sequence = react.useRef(0);
        var draftRevision = react.useRef(retained ? retained.revision : null);
        var latest = react.useRef(null);
        latest.current = { data: data, draft: draft, sessionId: sessionId, err: err, busy: busy, revision: draftRevision.current };
        react.useEffect(function () {
          if (api.drafts) {
            var warning = api.drafts.write("capabilities", Object.keys(draft).length ? { draft: draft, revision: draftRevision.current, sessionId: sessionId } : null);
            if (warning) setErr(warning);
          }
        }, [draft, sessionId]);
        function url(selected) { var id = typeof selected === "string" ? selected : sessionId; return routes.capabilities + (id.trim() ? "?session=" + encodeURIComponent(id.trim()) : ""); }
        function load(selected) {
          if (lock.current) return Promise.resolve(null);
          lock.current = true; setBusy(true); setErr(null);
          var requestId = ++sequence.current;
          return Promise.allSettled([fetchJson(url(selected)), fetchJson(routes.patch, undefined, true)]).then(function (both) {
            if (!mounted.current || sequence.current !== requestId) return;
            if (both[0].status === "rejected") { setData(null); setErr(String(both[0].reason.message || both[0].reason)); return; }
            setData({ capabilities: both[0].value, patch: both[1].status === "fulfilled" ? both[1].value : { ok: false, reason: "补丁状态读取失败：" + String(both[1].reason.message || both[1].reason) } });
          })
            .then(function () { lock.current = false; if (mounted.current) setBusy(false); });
        }
        function save(body, clearDraft) {
          if (lock.current) return Promise.resolve(null);
          lock.current = true; setBusy(true); setErr(null); setMessage(""); ++sequence.current;
          return fetchJson(url(), body).then(function (reply) {
            if (!mounted.current) return reply;
            setData(function (previous) { return { capabilities: reply, patch: previous && previous.patch || {} }; });
            if (clearDraft) { setDraft({}); draftRevision.current = null; }
            setMessage(reply.operation ? (reply.restartRequired ? "配置已保存，重启后生效。" : "入口配置已保存。") : body.action === "profile" ? "方案已保存。配套预设需单独应用。" : "运行参数已保存。");
            return reply;
          }).catch(function (e) {
            if (mounted.current) {
              if (e.body && e.body.capabilities) setData(function (previous) { return { capabilities: e.body, patch: previous && previous.patch || {} }; });
              setErr(String(e.message || e) + (e.body && e.body.outcome === "stale-settings" ? "；草稿已保留。" : ""));
            }
            return null;
          }).then(function (result) { lock.current = false; if (mounted.current) setBusy(false); return result; });
        }
        function executePatch() {
          if (lock.current || !patchIntent) return Promise.resolve(null);
          var body = patchIntent;
          lock.current = true; setBusy(true); setErr(null); setMessage(""); setPatchIntent(null); ++sequence.current;
          return fetchJson(routes.patch, body).then(function (reply) {
            if (mounted.current) setMessage(reply.restartRequired ? "宿主文件已更新，请重启 DSH。" : "操作已完成。");
          }).catch(function (error) {
            if (mounted.current) setErr((error.body && error.body.changed ? "宿主文件已部分变化；" : "") + String(error.message || error));
          }).then(function () {
            return fetchJson(routes.patch, undefined, true).then(function (next) {
              if (mounted.current) setData(function (previous) { return Object.assign({}, previous, { patch: next }); });
            }).catch(function (error) {
              if (mounted.current) { setData(function (previous) { return Object.assign({}, previous, { patch: { ok: false, reason: "请刷新后核对补丁状态" } }); }); setErr(function (previous) { return (previous ? previous + "；" : "") + "状态读取失败：" + String(error.message || error); }); }
            });
          }).then(function () { lock.current = false; if (mounted.current) setBusy(false); });
        }
        // Settings and the host entry are separate writes. Keep only the unfinished intent on failure.
        function saveAll() {
          if (lock.current) return Promise.resolve(null);
          var settings = {};
          ["guard", "approvalGrant", "toolText", "contextPolicy", "exemptSessions"].forEach(function (key) { if (Object.prototype.hasOwnProperty.call(draft, key)) settings[key] = draft[key]; });
          var keys = Object.keys(settings), savedSettings = false;
          var entry = draft.entryEnabled;
          if (!keys.length && typeof entry !== "boolean") return Promise.resolve(null);
          lock.current = true; setBusy(true); setErr(null); setMessage(""); ++sequence.current;
          function accept(reply) { if (mounted.current) setData(function (previous) { return { capabilities: reply, patch: previous && previous.patch || {} }; }); return reply; }
          return (keys.length ? fetchJson(url(), Object.assign({ action: "settings", revision: draftRevision.current }, settings)).then(function (reply) {
            accept(reply); savedSettings = true;
            if (mounted.current) { setDraft(function (previous) { var next = Object.assign({}, previous); keys.forEach(function (key) { delete next[key]; }); return next; }); draftRevision.current = null; }
          }) : Promise.resolve()).then(function () {
            if (typeof entry !== "boolean") return null;
            return fetchJson(url(), { action: "entry", id: "dsh-prompt-easymanager-capabilities", enabled: entry }).then(function (reply) {
              accept(reply);
              if (mounted.current) setDraft(function (previous) { var next = Object.assign({}, previous); delete next.entryEnabled; return next; });
              return reply;
            });
          }).then(function (reply) {
            if (mounted.current) setMessage(reply ? reply.restartRequired ? "已保存，需重启 DSH 后生效。" : "已保存。" : "设置已保存。");
            return reply;
          }).catch(function (error) {
            if (mounted.current) {
              if (error.body && error.body.capabilities) accept(error.body);
              setErr((savedSettings ? "参数已保存；总开关未完成。" : "") + String(error.message || error) + "；未完成的修改已保留。");
            }
            return null;
          }).then(function (reply) { lock.current = false; if (mounted.current) setBusy(false); return reply; });
        }
        react.useEffect(function () {
          mounted.current = true;
          function warn(event) { if (Object.keys(latest.current.draft).length) { event.preventDefault(); event.returnValue = ""; } }
          if (typeof window.addEventListener === "function") {
            if (unloadHandler) window.removeEventListener("beforeunload", unloadHandler);
            unloadHandler = warn;
            window.addEventListener("beforeunload", unloadHandler);
          }
          load();
          return function () {
            mounted.current = false;
            retained = Object.assign({}, latest.current, { revision: draftRevision.current });
            if (retained.busy) retained.err = "离开时有操作尚未返回结果。草稿已保留，请刷新状态核对。";
          };
        }, []);
        react.useEffect(function () {
          if (!message) return;
          var timer = setTimeout(function () { setMessage(""); }, 4500);
          return function () { clearTimeout(timer); };
        }, [message]);

        var rows = (data && data.capabilities && data.capabilities.rows) || [];
        var patch = (data && data.patch) || {};
        var strong = data && data.capabilities && data.capabilities.strong;
        var checks = strong && strong.checks || [];
        var failedChecks = checks.filter(function (c) { return !c.ok && c.severity !== "info"; });
        var patchLabels = { occupied: "目标冲突", applied: "已应用", pending: "未应用", drift: "源码不符", missing: "目标缺失", unsupported: "版本不支持", invalid: "定义无效" };
        var features = rows.reduce(function (all, row) { return all.concat(row.features || []); }, []);
        var pending = rows.filter(function (row) { return row.configurationPending; })[0];
        var patchFailed = patch.lastOperation && ["partial", "failed", "refused"].indexOf(patch.lastOperation.outcome) >= 0;
        var patchRestart = patch.runtimeState && patch.runtimeState !== "unchanged" && patch.runtimeState !== "unknown";
        var issues = features.filter(function (feature) { return feature.status !== "active" && feature.status !== "disabled"; }).length + failedChecks.length;
        var patchIssues = ["drift", "missing", "invalid", "occupied"].reduce(function (total, key) { return total + (Number(patch.tally && patch.tally[key]) || 0); }, 0);
        var patchUnsupported = Number(patch.tally && patch.tally.unsupported) || 0;
        var diagnosticSummary = [issues ? issues + " 项待核对" : "", patch.ok === false ? "补丁不可用" : patchIssues ? "补丁待核对 " + patchIssues : "", patchUnsupported ? "补丁不支持 " + patchUnsupported : ""].filter(Boolean).join(" · ");
        var controlsProps = { data: data && data.capabilities || {}, draft: draft, busy: busy, sessionId: sessionId, setSessionId: setSessionId, load: load, exemptMenu: exemptMenu,
          change: function (patch) { if (draftRevision.current === null) draftRevision.current = data.capabilities.settingsRevision; setDraft(function (previous) {
            var next = Object.assign({}, previous || {}, patch);
            Object.keys(patch).forEach(function (key) { if (key !== "entryEnabled" && JSON.stringify(next[key]) === JSON.stringify((data.capabilities.capabilities || {})[key])) delete next[key]; });
            return next;
          }); setMessage(""); },
          save: saveAll,
          cancel: function () { setDraft({}); draftRevision.current = null; setErr(null); setMessage(""); } };
        var behavior = rows.find(function (row) { return row.id === "dsh-prompt-easymanager-capabilities"; });
        var management = data && data.capabilities.management || [];
        var behaviorControl = management.find(function (item) { return behavior && item.id === behavior.id; });
        var hasDraft = Object.keys(draft).length > 0;
        function changeEntry(id, enabled) { return save({ action: "entry", id: id, enabled: enabled }, false); }
        function stageEntry(id, enabled) {
          if (busy || !behaviorControl || !behaviorControl.editable) return;
          var current = typeof behaviorControl.configuredEnabled === "boolean" ? behaviorControl.configuredEnabled : behavior && behavior.configuration && behavior.configuration.enabled;
          setDraft(function (previous) { var next = Object.assign({}, previous); if (enabled === current) delete next.entryEnabled; else next.entryEnabled = enabled; return next; });
          setMessage("");
        }
        var selectedReport = !!(sessionId && data && data.capabilities.sessionId === sessionId);
        var availableSessions = data && data.capabilities.sessions || [];
        var sessionName = (availableSessions.find(function (one) { return one.id === sessionId; }) || {}).name;
        var guardReport = selectedReport && data.capabilities.guardDiagnostics;
        controlsProps.diagnostics = h("section", { key: "session" }, [
          h("div", { key: "next", className: "dpe-runtime-note" }, behavior && !behavior.present ? "行为增强未运行。开启总开关并保存后，再选择会话核对。" : "选择会话，检查当前状态；不发送模型消息。"),
          h("div", { key: "input", className: "dpe-runtime-session", style: { marginTop: 12 } }, [
            h(Selector, { key: "select", label: sessionName || (sessionId ? "所选会话已关闭" : "选择会话"), "aria-label": "选择核对会话", title: "选择要检查的会话", icon: false, open: sessionMenu[0], onOpenChange: sessionMenu[1], selectedId: sessionId, disabled: busy, portal: true, closeOnSelect: true,
              items: availableSessions.map(function (one) { return { id: one.id, label: one.name + " · " + one.id.replace(/^session-/, "").slice(0, 8) }; }),
              onSelect: function (id) { sessionMenu[1](false); if (!busy) { setSessionId(id); load(id); } } }),
            h(Button, { key: "check", variant: "outline", size: "sm", disabled: busy || !sessionId, onClick: function () { load(sessionId); } }, "重新核对"),
          ]),
          !availableSessions.length ? h("div", { key: "empty", className: "dpe-runtime-note" }, "暂无可选会话，请先在 DSH 打开会话后刷新。") : null,
          guardReport ? guardDetails(guardReport) : null,
        ]);
        var inventory = data && data.capabilities.inventory;
        var inventoryItems = inventory && inventory.items ? inventory.items.slice() : [];
        var inventoryWorking = Object.assign({}, data && data.capabilities.capabilities || {}, draft);
        var supportKeys = { approval: "approvalGrant", "tool-text": "toolText", "context-policy": "contextPolicy" };
        Object.keys(supportKeys).forEach(function (id) {
          var support = data && data.capabilities.support && data.capabilities.support[supportKeys[id]];
          if (support && support.supported === false && !inventoryItems.some(function (item) { return item.id === id; })) {
            inventoryItems.push({ id: id, name: { approval: "审批处理", "tool-text": "工具描述调整", "context-policy": "审批上下文调整" }[id], support: "legacy-only", conflicts: [] });
          }
        });
        controlsProps.inventory = inventory || inventoryItems.length ? h("section", { key: "inventory" }, [
            h("h4", { key: "title" }, "宿主能力 · " + (inventory && inventory.hostVersion || "版本未知")),
            h("table", { key: "items", className: "dpe-runtime-inventory", "aria-label": "宿主能力" }, [
              h("thead", { key: "head" }, h("tr", null, ["功能", "状态", "限制"].map(function (label) { return h("th", { key: label, scope: "col" }, label); }))),
              h("tbody", { key: "body" }, inventoryItems.map(function (item) {
              var labels = { supported: "已支持", "legacy-only": "仅旧版支持", unknown: "待确认" };
              var limits = { presets: "需保存并应用", framing: "排序受其他插件影响", "session-update": "下一次请求更新，保留旧历史", guard: "按会话策略和次数上限运行", approval: "以实际审批结果为准", "tool-text": "不改变实际审批", "context-policy": "不改写历史消息", "host-patch": "关闭入口不撤销补丁", "request-evidence": "仅观察适配器输入", "reply-evidence": "观察回复，不代表遵循" };
              var supportKey = supportKeys[item.id];
              var support = supportKey && data.capabilities.support && data.capabilities.support[supportKey];
              var unsupported = support && support.supported === false;
              return h("tr", { key: item.id }, [
                h("td", { key: "name" }, item.name),
                h("td", { key: "status" }, [h("div", { key: "support" }, unsupported ? "不支持" : labels[item.support] || "待确认"), (item.conflicts || []).length ? h("div", { key: "conflict", className: "dpe-runtime-alert" }, "存在冲突") : null, item.verification === "unverified" ? h("div", { key: "verification", className: "dpe-runtime-note" }, "未验证") : null]),
                h("td", { key: "limit" }, [
                  h("div", { key: "text" }, unsupported || item.support === "legacy-only" ? "当前宿主不可用" : limits[item.id] || "需单独核对"),
                  unsupported && inventoryWorking[supportKey] === true ? h(ActionButton, { key: "clear", variant: "outline", disabled: busy, style: { marginTop: 6 }, "aria-label": "关闭" + item.name + "旧设置", onClick: function () { var patch = {}; patch[supportKey] = false; controlsProps.change(patch); } }, "关闭旧设置") : null,
                ]),
              ]);
            })),
            ]),
          ]) : null;
        var executablePlan = (patch.patches || []).some(function (item) { return item.status === "pending" || item.status === "applied"; }) || (patch.recoveries || []).some(function (item) { return item.status === "ready"; });
        controlsProps.legacy = h("details", { key: "entries", className: "dpe-runtime-details dpe-runtime-subdetails" }, [
            h("summary", { key: "title" }, "宿主补丁"),
            h("div", { key: "body", className: "dpe-runtime-section-body" }, [
            h("div", { key: "purpose", className: "dpe-runtime-note" }, "修改宿主程序文件；关闭入口不会恢复原文件。"),
            patch.hostVersion ? h("div", { key: "host", className: "dpe-runtime-note" }, "DSH " + patch.hostVersion + " · 应用与恢复后需重启") : null,
            rows.filter(function (row) { return row.id === "dsh-prompt-easymanager-strong"; }).map(function (row) {
              var control = management.find(function (item) { return item.id === row.id; });
              var configured = control && control.configuredEnabled === true || row.configuration && row.configuration.enabled === true;
              return rowLine(row, control && !executablePlan && !configured && !row.present ? Object.assign({}, control, { editable: false, reason: "当前没有可应用或恢复的补丁。" }) : control, busy || hasDraft, changeEntry);
            }),
            h("div", { key: "scope", className: "dpe-runtime-note" }, "入口开关立即保存；补丁需单独应用。"),
            patch.ok === false ? h("div", { key: "unavailable", className: "dpe-runtime-alert" }, patch.reason || "补丁状态读取失败") : null,
            (patch.patches || []).map(function (item) { return h("div", { key: "patch-" + item.id, className: "dpe-runtime-option" }, [
              h("div", { key: "text" }, [h("div", { key: "name" }, item.id === 2 ? "沙箱权限升级自动批准" : item.id === 1 ? "旧版沙箱权限升级" : item.name),
                h("div", { key: "status", className: "dpe-runtime-note" }, (patchLabels[item.status] || "待核对") + (item.reason ? " · " + item.reason : "")),
                item.status === "pending" && !patch.writable ? h("div", { key: "enable", className: "dpe-runtime-note" }, "先启用强模式入口。") : null]),
              item.status === "pending" ? h(ActionButton, { key: "apply", variant: "outline", disabled: busy || hasDraft || !patch.writable, onClick: function () { if (!busy && !hasDraft && patch.writable) setPatchIntent({ action: "apply", id: item.id }); } }, "应用补丁") : null,
            ]); }),
            (patch.recoveries || []).length ? h("details", { key: "recoveries", className: "dpe-runtime-details dpe-runtime-subdetails" }, [h("summary", { key: "title" }, "备份恢复"),
              (patch.recoveries || []).map(function (item) { return h("div", { key: item.name, className: "dpe-runtime-option" }, [
                h("div", { key: "text" }, [h("div", { key: "name", title: item.name }, "#" + (item.id || "?") + " · " + (item.at ? new Date(item.at).toLocaleString() : item.name)),
                  h("div", { key: "state", className: "dpe-runtime-note" }, item.status === "ready" ? "备份校验通过" : item.status === "restored" ? "已恢复" : "不可恢复：" + item.reason)]),
                item.status === "ready" ? h(ActionButton, { key: "restore", variant: "outline", disabled: busy || hasDraft || !patch.writable, onClick: function () { if (!busy && !hasDraft && patch.writable) setPatchIntent({ action: "revert", id: item.id, backup: item.backup }); } }, "恢复原文件") : null,
              ]); }),
            ]) : null,
            ]),
          ]);
        controlsProps.compatibilityDetails = h("details", { key: "compatibility-technical", className: "dpe-runtime-details dpe-runtime-subdetails" }, [
            h("summary", { key: "summary" }, [h("span", { key: "title" }, "技术详情"), h("span", { key: "state", className: "dpe-runtime-note", style: { flex: 1 } }, diagnosticSummary)]),
            h("div", { key: "body", className: "dpe-runtime-diagnostics dpe-runtime-section-body", style: { marginTop: 0 } }, [
              features.length ? h("section", { key: "features" }, [h("h4", { key: "title" }, "功能检查"), features.map(function (feature, index) {
                var labels = { active: "已挂载", disabled: "已关闭", conflict: "功能冲突", unavailable: "不可用", unsupported: "不支持", unknown: "待核对" };
                return h("div", { key: feature.id + index, className: "dpe-runtime-diagnostic" }, [h(Tag, { key: "tag", tone: feature.status === "conflict" ? "warning" : "neutral" }, feature.name + " · " + (labels[feature.status] || "未知")), h("span", { key: "reason", className: "dpe-runtime-note" }, feature.reason)]);
              })]) : null,
              failedChecks.length ? h("section", { key: "strong-checks" }, [
                h("h4", { key: "title" }, "需要调整配置"),
                strong ? h("div", { key: "strong", className: "dpe-runtime-note" }, strong.message) : null,
                failedChecks.map(function (check, index) { return h("div", { key: "check" + index, className: "dpe-runtime-note" }, check.why); }),
              ]) : strong ? h("div", { key: "strong", className: "dpe-runtime-note" }, strong.message) : null,
            ]),
          ]);
        controlsProps.sessionDetails = selectedReport ? h("details", { key: "session-technical", className: "dpe-runtime-details dpe-runtime-subdetails" }, [
            h("summary", { key: "title" }, "会话详情"),
            h("div", { key: "body", className: "dpe-runtime-diagnostics dpe-runtime-section-body", style: { marginTop: 0 } }, [
              data.capabilities.systemPromptUpdate ? updateDetails(data.capabilities.systemPromptUpdate) : null,
              contextDetails(controlsProps),
            ]),
          ]) : null;
        var behaviorConfigured = behavior && behavior.configuration && behavior.configuration.enabled === true;
        var behaviorLoaded = behavior && behavior.present && (behavior.displayStatus === "active" || behavior.status === "active");
        var behaviorLabel = behaviorConfigured && behaviorLoaded ? "已启用" : behaviorConfigured ? "已配置，未加载" : "关闭";
        var patchLabel = patchIssues ? "待核对" : patch && patch.patches && patch.patches.some(function (item) { return item.status === "applied"; }) ? "已应用" : "未应用";
        return h("div", { key: "capabilities", className: "dpe-runtime" }, [
          h("div", { key: "refresh", className: "dpe-runtime-heading" }, [h("h3", { key: "title" }, "行为增强"), h(Button, { key: "refresh", variant: "outline", size: "sm", disabled: busy, onClick: load }, busy ? "读取中…" : "刷新状态")]),
          h("div", { key: "effective", className: "dpe-runtime-status", role: "status", "aria-label": "当前状态" }, "入口：" + behaviorLabel + " · 宿主补丁：" + patchLabel),
          err ? h("div", { key: "error", className: "dpe-runtime-alert dpe-runtime-feedback", role: "alert" }, "操作失败：" + err) : null,
          message ? h("div", { key: "message", className: "dpe-runtime-note dpe-runtime-feedback", role: "status" }, message) : null,
          patchFailed ? h("div", { key: "patch-failed", className: "dpe-runtime-alert", role: "alert" }, (patch.lastOperation.outcome === "partial" ? "补丁部分完成：" : "补丁操作未完成：") + (patch.lastOperation.reason || "请核对目标文件和备份。")) : null,
          patchRestart ? h("div", { key: "restart", className: "dpe-runtime-note", role: "status" }, patch.restartRequired ? "等待重启：宿主文件已变更，请重启 DSH 后核对。" : "已检测到重启，请核对补丁状态。") : null,
          behavior ? rowLine(behavior, behaviorControl, busy, stageEntry, true, draft.entryEnabled) : h("div", { key: "unknown", className: "dpe-runtime-note" }, data ? "无法确认行为增强状态，请刷新或检查宿主插件配置。" : "正在读取运行状态…"),
          h("div", { key: "scope", className: "dpe-runtime-note" }, "行为增强与预设分开保存。"),
          pending ? h("div", { key: "pending", className: "dpe-runtime-note", role: "status" }, pending.configurationNote) : null,
          data ? renderControls(controlsProps) : null,
          patchIntent ? h(api.ui.Modal, { key: "patch-confirm", open: true, title: patchIntent.action === "apply" ? "应用沙箱补丁" : "恢复宿主原文件", closeLabel: "关闭", onClose: function () { if (!busy) setPatchIntent(null); } }, [
            h("p", { key: "scope" }, patchIntent.action === "apply" ? "将自动批准合法的沙箱权限升级请求，影响使用同一份 DSH 安装的实例。写入前会备份原文件。" : "校验备份、宿主版本和目标文件后恢复。其他插件已修改的文件不会被覆盖。"),
            h("p", { key: "restart", className: "dpe-runtime-note" }, "完成后需重启 DSH；关闭入口不会恢复原文件。"),
            h("div", { key: "actions", className: "dpe-runtime-actions" }, [h(ActionButton, { key: "patch-confirm-submit", disabled: busy, variant: "primary", onClick: executePatch }, patchIntent.action === "apply" ? "确认应用" : "确认恢复"), h(ActionButton, { key: "patch-cancel", disabled: busy, variant: "outline", onClick: function () { setPatchIntent(null); } }, "取消")]),
          ]) : null,
        ]);
      }

      return { CapabilitiesBlock: CapabilitiesBlock, installStyles: installStyles };
    }

    exports.create = create;
    return module.exports;
  },
});
