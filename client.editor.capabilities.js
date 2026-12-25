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
      var Input = api.ui.Input;
      var h = react.createElement;
      var routes = api.routes || {};
      var retained = api.drafts && api.drafts.read("capabilities");
      if (retained && (!retained.draft || typeof retained.draft !== "object" || Array.isArray(retained.draft) || (retained.revision !== null && typeof retained.revision !== "string") || (retained.sessionId != null && typeof retained.sessionId !== "string"))) retained = null;
      var unloadHandler = null;

      function installStyles() {
        if (typeof document === "undefined" || !document.head || document.getElementById("dpe-runtime-style")) return;
        var style = document.createElement("style");
        style.id = "dpe-runtime-style";
        style.textContent = `
          .dpe-runtime{display:flex;flex-direction:column;gap:0;font-size:13px;line-height:1.6;min-width:0;container-type:inline-size;container-name:dpe-runtime}
          .dpe-runtime>.dpe-page-block:first-child{border-top:0;padding-top:0}
          .dpe-runtime-heading{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:12px}
          .dpe-runtime-heading h3{margin:0}
          .dpe-runtime-note{font-size:12px;line-height:1.6;color:var(--dsw-alias-label-tertiary);overflow-wrap:anywhere}
          .dpe-runtime-entry{display:grid;grid-template-columns:minmax(0,1fr) auto 40px;align-items:center;gap:8px 16px;padding:12px 0;border-top:1px solid var(--dsw-alias-border-l2)}
          .dpe-runtime-entry:first-child{border-top:0}
          .dpe-runtime-entry-title{font-weight:500;margin-bottom:2px}
          .dpe-runtime-entry .dpe-runtime-note{margin-top:4px}
          .dpe-runtime-option{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:16px;align-items:center;padding:12px 0;border-bottom:1px solid var(--dsw-alias-border-l2)}
          .dpe-runtime-option-label{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:2px}
          .dpe-runtime-formgrid{display:grid;grid-template-columns:minmax(130px,.65fr) minmax(0,1.35fr);gap:24px;margin-top:16px}
          .dpe-runtime-field{display:flex;flex-direction:column;gap:8px;min-width:0}
          .dpe-runtime-field label{font-size:13px}
          .dpe-runtime-actions{display:flex;justify-content:flex-end;flex-wrap:wrap;gap:8px;margin-top:16px}
          .dpe-runtime-alert{font-size:12px;line-height:1.7;color:var(--dsw-alias-state-danger-primary);overflow-wrap:anywhere}
          .dpe-runtime-feedback{margin:0 0 12px}
          .dpe-runtime-profiles{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}
          .dpe-runtime-profile{border:1px solid var(--dsw-alias-border-l2);border-radius:8px;padding:14px;display:flex;flex-direction:column;gap:8px;min-width:0}
          .dpe-runtime-profile-title{display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;font-weight:500}
          .dpe-runtime-profile-actions{display:flex;justify-content:flex-end;margin-top:auto;padding-top:4px}
          .dpe-runtime-preview{padding:16px;margin-top:12px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;min-width:0}
          .dpe-runtime-preview h4{font-size:13px;font-weight:600;margin:0 0 10px}
          .dpe-runtime-preview .dpe-runtime-note{margin-top:6px}
          .dpe-runtime-preview .dpe-runtime-actions{gap:8px}
          .dpe-runtime-details summary{cursor:pointer;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;list-style:none}
          .dpe-runtime-details summary::-webkit-details-marker{display:none}
          .dpe-runtime-details summary>span:first-child{font-weight:500}
          .dpe-runtime-details summary::after{content:'＋';color:var(--dsw-alias-label-tertiary)}
          .dpe-runtime-details[open]>summary::after{content:'−'}
          .dpe-runtime-details summary .dpe-runtime-note{margin-left:auto;font-weight:400}
          .dpe-runtime-manual>div{margin-top:12px}
          .dpe-runtime-compat{margin-top:16px}
          .dpe-runtime-compat .dpe-runtime-option:last-child{border-bottom:0}
          .dpe-runtime-diagnostics{display:flex;flex-direction:column;gap:20px;margin-top:20px}
          .dpe-runtime-diagnostics h4{font-size:13px;margin:0 0 12px;font-weight:600}
          .dpe-runtime-diagnostic{display:flex;flex-direction:column;align-items:flex-start;gap:6px;margin-top:12px;min-width:0}
          .dpe-runtime-session{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:12px}
          .dpe-runtime-session>div{flex:1 1 200px;min-width:0}
          .dpe-runtime-context{margin-top:12px}
          .dpe-runtime-context>div{margin-top:10px}
          .dpe-runtime-metrics{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px 16px;margin:12px 0;font-size:12px}
          .dpe-runtime-metrics>div{display:flex;gap:8px;justify-content:space-between;min-width:0}
          .dpe-runtime-metrics dt{color:var(--dsw-alias-label-tertiary)}
          .dpe-runtime-metrics dd{margin:0;font-variant-numeric:tabular-nums}
          .dpe-runtime pre{max-height:240px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;min-width:0}
          @container dpe-runtime (max-width:640px){.dpe-runtime-profiles{grid-template-columns:1fr;gap:8px}.dpe-runtime-profile{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:4px 12px;padding:12px}.dpe-runtime-profile-title{justify-content:flex-start}.dpe-runtime-profile-description{grid-column:1;grid-row:2}.dpe-runtime-profile-actions{grid-column:2;grid-row:1/3;align-self:center;margin:0;padding:0}.dpe-runtime-formgrid{grid-template-columns:1fr;gap:16px}.dpe-runtime-metrics{grid-template-columns:repeat(2,minmax(0,1fr))}}
        `;
        document.head.appendChild(style);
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

      function rowLine(row, control, busy, onEntry) {
        var status = row.displayStatus || (row.status === "failed" ? "failed" : row.present ? "active" : "unknown");
        var last = control && control.lastChange;
        var waiting = last && !last.superseded && last.application === "restart-required" && !last.runtimeMatches;
        if (waiting) status = "restart-required";
        var labels = { failed: "加载失败", active: "已加载", disabled: "未启用", "restart-required": "等待加载或重启", conflict: "功能冲突", "config-required": "配置不满足", unknown: "未加载，配置状态未知" };
        var tone = status === "failed" ? "danger" : status === "active" ? "success" : ["restart-required", "conflict", "config-required"].indexOf(status) >= 0 ? "warning" : "neutral";
        var names = { "dsh-prompt-easymanager": "提示词管理", "dsh-prompt-easymanager-capabilities": "行为增强", "dsh-prompt-easymanager-strong": "强模式" };
        var name = names[row.id] || row.id;
        var enabled = waiting ? last.enabled : row.configuration && row.configuration.enabled === true;
        var result = last && (last.superseded ? "之后配置已变化，请以当前配置和加载状态为准" : ({ applied: "宿主已处理，请核对加载状态", "restart-required": last.runtimeMatches ? "配置和加载状态已核对" : "配置已保存，等待重启", overridden: "被其他配置覆盖", failed: last.changed === true ? "文件已变化，保存或加载未完成" : "操作失败", cancelled: "操作已取消", unknown: "结果未知" }[last.application] || "结果未知"));
        return h("div", { key: row.id, className: "dpe-runtime-entry" }, [
          h("div", { key: "body" }, [
            h("div", { key: "name", className: "dpe-runtime-entry-title" }, name),
            h("div", { key: "config", className: "dpe-runtime-note" }, "配置：" + (row.configuration && row.configuration.enabled === true ? "开启" : row.configuration && row.configuration.enabled === false ? "关闭" : "未知") + " · 进程：" + (row.present ? "已加载" : row.status === "failed" ? "加载失败" : "未加载")),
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
        var loaded = !!(behavior && behavior.present && behavior.status !== "failed");
        var retry = working.guard && working.guard.retryMax != null ? working.guard.retryMax : "";
        var invalidRetry = retry !== "" && (!Number.isInteger(Number(retry)) || Number(retry) < 0 || Number(retry) > 5);
        function toggle(key, label, help) {
          var support = props.data.support && props.data.support[key];
          var unsupported = support && support.supported === false;
          return h("div", { key: key, className: "dpe-runtime-option" }, [
            h("div", { key: "text" }, [
              h("div", { key: "title", className: "dpe-runtime-option-label" }, [h("span", { key: "label" }, label), unsupported ? h(Tag, { key: "support", tone: "neutral" }, "不支持") : null]),
              h("div", { key: "help", className: "dpe-runtime-note" }, unsupported ? support.reason : help),
            ]),
            h(Switch, { key: "switch", label: label, checked: working[key] === true, disabled: props.busy || !!(unsupported && working[key] !== true),
              onChange: function () { var patch = {}; patch[key] = working[key] !== true; props.change(patch); } }),
          ]);
        }
        return h("section", { key: "controls", className: "dpe-page-block" }, [
          h("div", { key: "heading", className: "dpe-runtime-heading" }, [h("h3", { key: "title" }, "运行参数"), h("span", { key: "state", className: "dpe-runtime-note", role: "status" }, (loaded ? "已加载" : "未运行 · 启用行为增强后生效") + (hasDraft ? " · 未保存" : ""))]),
          toggle("approvalGrant", "EM 审批处理", "自动处理工具审批，受会话审批策略限制。"),
          h("div", { key: "fields", className: "dpe-runtime-formgrid" }, [
            h("div", { key: "limit", className: "dpe-runtime-field" }, [
              h("label", { key: "label", htmlFor: "dpe-runtime-retry" }, "续跑上限"),
              h(Input, { key: "input", id: "dpe-runtime-retry", type: "number", min: 0, max: 5, value: retry, disabled: props.busy, "aria-label": "续跑上限",
                onChange: function (event) { props.change({ guard: event.target.value === "" ? null : { retryMax: event.target.value } }); } }),
              h("span", { key: "hint", className: invalidRetry ? "dpe-runtime-alert" : "dpe-runtime-note", role: invalidRetry ? "alert" : undefined }, invalidRetry ? "请输入 0–5 的整数，或留空。" : "0 为关闭；留空使用默认值。"),
            ]),
            h("div", { key: "exempt", className: "dpe-runtime-field" }, [
              h("label", { key: "label", htmlFor: "dpe-runtime-exempt" }, "豁免会话"),
              h("textarea", { key: "input", id: "dpe-runtime-exempt", rows: 3, style: Object.assign({}, api.style.FORM_TEXTAREA, { minHeight: 88 }), disabled: props.busy,
                "aria-label": "会话豁免", placeholder: "每行一个会话 ID", value: (working.exemptSessions || []).join("\n"),
                onChange: function (event) { props.change({ exemptSessions: event.target.value.split(/\r?\n/).map(function (id) { return id.trim(); }).filter(Boolean) }); } }),
              h("span", { key: "help", className: "dpe-runtime-note" }, "这些会话不使用行为增强。"),
            ]),
          ]),
          h("details", { key: "compatibility", className: "dpe-runtime-details dpe-runtime-compat" }, [
            h("summary", { key: "title" }, [h("span", { key: "label" }, "兼容选项"), h("span", { key: "status", className: "dpe-runtime-note" }, ["toolText", "contextPolicy"].filter(function (key) { return props.data.support && props.data.support[key] && props.data.support[key].supported === false; }).length ? "当前 DSH 存在不支持项" : "工具描述与审批说明")]),
            toggle("toolText", "调整工具描述中的审批话术", "只改说明文字，不改变工具参数和审批规则。"),
            toggle("contextPolicy", "审批上下文说明", "按会话实际策略生成，不修改历史消息。"),
          ]),
          h("div", { key: "save", className: "dpe-runtime-actions" }, [
            h(ActionButton, { key: "save", variant: "primary", disabled: props.busy || !hasDraft || invalidRetry, onClick: props.save }, "保存"),
            h(ActionButton, { key: "cancel", variant: "outline", disabled: props.busy || !hasDraft, onClick: props.cancel }, "取消"),
          ]),
        ]);
      }

      function renderProfiles(props) {
        var profiles = props.data.profiles || [];
        if (!profiles.length) return null;
        var preview = props.profilePreview && profiles.find(function (item) { return item.id === props.profilePreview.id; });
        var hasDraft = Object.keys(props.draft).length > 0;
        var stateLabels = { active: "已加载", "restart-required": "已保存，待加载", conflict: "存在冲突", failed: "需核对失败项" };
        return h("section", { key: "profiles", className: "dpe-page-block" }, [
          h("div", { key: "heading", className: "dpe-runtime-heading" }, [h("h3", { key: "title" }, "运行方案"), h(Button, { key: "refresh", variant: "outline", size: "sm", disabled: props.busy, onClick: props.load }, props.busy ? "读取中…" : "刷新状态")]),
          hasDraft ? h("div", { key: "hint", className: "dpe-runtime-note dpe-runtime-feedback" }, "请先保存或取消运行参数修改。") : null,
          h("div", { key: "grid", className: "dpe-runtime-profiles" }, profiles.map(function (profile) {
            var state = (props.data.profileState || []).find(function (item) { return item.id === profile.id; });
            return h("div", { key: profile.id, className: "dpe-runtime-profile" }, [
              h("div", { key: "title", className: "dpe-runtime-profile-title" }, [h("span", { key: "name" }, profile.name), state && state.configured ? h(Tag, { key: "active", tone: state.active ? "success" : "warning" }, state.active && profile.id === "native" ? "入口已关闭" : stateLabels[state.status] || "已保存") : null]),
              h("div", { key: "desc", className: "dpe-runtime-note dpe-runtime-profile-description" }, profile.description),
              h("div", { key: "actions", className: "dpe-runtime-profile-actions" }, h(ActionButton, { variant: "outline", size: "sm", disabled: props.busy || hasDraft, onClick: function () { props.setProfilePreview({ id: profile.id, revision: props.data.settingsRevision }); } }, "预览方案")),
            ]);
          })),
          preview ? h("div", { key: "preview", className: "dpe-runtime-preview", role: "region", "aria-label": "能力方案预览" }, [
            h("h4", { key: "title" }, preview.name + " · 预览"),
            h("div", { key: "entries", className: "dpe-runtime-note" }, "行为增强入口：" + (preview.entries.capabilities ? "开启" : "关闭") + "；强模式入口：" + (preview.entries.strong ? "开启" : "关闭")),
            h("div", { key: "settings", className: "dpe-runtime-note" }, "续跑上限：" + (preview.settings.guard ? preview.settings.guard.retryMax : "使用默认值（入口关闭）") + "；EM 审批处理：" + (preview.settings.approvalGrant ? "开启" : "关闭") + "；工具描述及审批上下文调整：关闭"),
            h("div", { key: "boundary", className: "dpe-runtime-note" }, "保留当前预设和会话豁免；宿主补丁需单独应用或回滚。"),
            h("div", { key: "actions", className: "dpe-runtime-actions" }, [
              h(ActionButton, { key: "apply", variant: "primary", disabled: props.busy || hasDraft || props.profilePreview.revision !== props.data.settingsRevision,
                onClick: function () { props.applyProfile(preview.id, props.profilePreview.revision); } }, "应用运行设置"),
              preview.templateId && props.previewTemplate ? h(ActionButton, { key: "template", variant: "outline", disabled: props.busy || hasDraft, onClick: function () { props.previewTemplate(preview.templateId); } }, "预览配套预设") : null,
              h(ActionButton, { key: "cancel", variant: "outline", disabled: props.busy, onClick: function () { props.setProfilePreview(null); } }, "取消"),
            ]),
            props.profilePreview.revision !== props.data.settingsRevision ? h("div", { key: "stale", className: "dpe-runtime-note" }, "设置已变化，请重新预览。") : null,
          ]) : null,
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

      function contextDetails(props) {
        var context = props.data.context || {};
        var labels = { managed: "已按实际策略生成", native: "宿主原文", blocked: "暂不处理", "not-applied": "宿主未保留生成结果", absent: "当前模式未提供", unavailable: "暂不可读", unsupported: "当前宿主不支持" };
        function body(text, title) { return text ? h("div", { key: title }, [h("div", { key: "title", className: "dpe-runtime-note" }, title), h("pre", { key: "body", style: api.style.PRE }, text)]) : null; }
        return h("section", { key: "context" }, [
          h("h4", { key: "title" }, "审批上下文对照"),
          h("div", { key: "state", className: "dpe-runtime-note" }, (labels[context.status] || "待核对") + (context.agentId ? " · 会话：" + context.agentId : "") + (context.policy ? " · 策略：" + context.policy : "")),
          context.reason ? h("div", { key: "reason", className: "dpe-runtime-note" }, context.reason) : null,
          context.source ? h("div", { key: "source", className: "dpe-runtime-note" }, "来源：" + context.source) : null,
          context.original || context.effective ? h("details", { key: "bodies", className: "dpe-runtime-details dpe-runtime-context" }, [
            h("summary", { key: "title" }, context.original === context.effective ? "查看审批说明（与原生一致）" : "对比审批说明"),
            context.original === context.effective ? body(context.original, "当前说明") : h("div", { key: "comparison", className: "dpe-page-grid" }, [body(context.original, "宿主原文"), body(context.effective, "实际装配")]),
          ]) : null,
          context.toolText ? h("div", { key: "tool", className: "dpe-runtime-note" }, "工具描述：" + (context.toolText.effective ? "已调整" : context.toolText.eligible ? "满足条件，尚未核对到调整" : context.toolText.configured ? "已配置，当前会话不满足条件" : "未配置") + (context.toolText.reason ? "；" + context.toolText.reason : "")) : null,
          context.note ? h("div", { key: "history", className: "dpe-runtime-note" }, context.note) : null,
        ]);
      }

      function CapabilitiesBlock(props) {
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
        var profilePreviewState = react.useState(null);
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
        function url() { return routes.capabilities + (sessionId.trim() ? "?session=" + encodeURIComponent(sessionId.trim()) : ""); }
        function load() {
          if (lock.current) return Promise.resolve(null);
          lock.current = true; setBusy(true); setErr(null);
          var requestId = ++sequence.current;
          return Promise.allSettled([fetchJson(url()), fetchJson(routes.patch, undefined, true)]).then(function (both) {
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
        var entrySummary = rows.filter(function (row) { return row.id !== "dsh-prompt-easymanager"; }).map(function (row) {
          var name = row.id === "dsh-prompt-easymanager-capabilities" ? "行为增强" : "强模式";
          return name + "：" + ({ active: "已加载", disabled: "关闭", failed: "失败", conflict: "冲突", "restart-required": "待加载", "config-required": "需配置" }[row.displayStatus] || (row.present ? "已加载" : "未加载"));
        }).join(" · ");
        var controlsProps = { data: data && data.capabilities || {}, draft: draft, busy: busy, sessionId: sessionId, setSessionId: setSessionId, load: load,
          profilePreview: profilePreviewState[0], setProfilePreview: profilePreviewState[1], previewTemplate: props.onPreviewTemplate,
          applyProfile: function (profile, revision) { return save({ action: "profile", profile: profile, revision: revision }, false).then(function (reply) { if (reply) profilePreviewState[1](null); }); },
          change: function (patch) { if (draftRevision.current === null) draftRevision.current = data.capabilities.settingsRevision; setDraft(function (previous) { return Object.assign({}, previous || {}, patch); }); },
          save: function () { return save(Object.assign({ action: "settings", revision: draftRevision.current }, draft), true); },
          cancel: function () { setDraft({}); draftRevision.current = null; setErr(null); setMessage(""); } };
        return h("div", { key: "capabilities", className: "dpe-runtime" }, [
          data ? renderProfiles(controlsProps) : null,
          data && data.capabilities.inventory ? h("details", { key: "inventory", className: "dpe-page-block dpe-runtime-details" }, [
            h("summary", { key: "title" }, "当前宿主能力清单 · " + (data.capabilities.inventory.hostVersion || "版本未知")),
            h("div", { key: "items" }, data.capabilities.inventory.items.map(function (item) {
              var labels = { supported: "已支持", "legacy-only": "仅旧版支持", unknown: "待确认" };
              return h("div", { key: item.id, className: "dpe-runtime-diagnostic", style: { display: "block", padding: "10px 0" } }, [
                h("div", { key: "name" }, item.name + " · " + labels[item.support] + (item.verification === "unverified" ? " · 未验证" : " · 有单项记录") + (item.conflicts.length ? " · 存在冲突或修改待核对" : "")),
                h("div", { key: "boundary", className: "dpe-runtime-note" }, item.boundary),
                h("div", { key: "evidence", className: "dpe-runtime-note" }, item.evidence),
                item.conflicts.map(function (reason, index) { return h("div", { key: index, className: "dpe-runtime-note" }, reason); }),
              ]);
            })),
          ]) : null,
          !data || !(data.capabilities.profiles || []).length ? h("div", { key: "refresh", className: "dpe-runtime-heading" }, [h("h3", { key: "title" }, "运行设置"), h(Button, { key: "refresh", variant: "outline", size: "sm", disabled: busy, onClick: load }, busy ? "读取中…" : "刷新状态")]) : null,
          err ? h("div", { key: "error", className: "dpe-runtime-alert dpe-runtime-feedback", role: "alert" }, "操作失败：" + err) : null,
          message ? h("div", { key: "message", className: "dpe-runtime-note dpe-runtime-feedback", role: "status" }, message) : null,
          patchFailed ? h("div", { key: "patch-failed", className: "dpe-runtime-alert", role: "alert" }, (patch.lastOperation.outcome === "partial" ? "补丁部分完成：" : "补丁操作未完成：") + (patch.lastOperation.reason || "请核对目标文件和备份。")) : null,
          patchRestart ? h("div", { key: "restart", className: "dpe-runtime-note", role: "status" }, patch.restartRequired ? "等待重启：宿主文件已变更，请重启 DSH 后核对。" : "已检测到重启，请核对补丁状态。") : null,
          data ? renderControls(controlsProps) : null,
          h("details", { key: "entries", className: "dpe-page-block dpe-runtime-details dpe-runtime-manual" }, [
            h("summary", { key: "summary" }, [h("span", { key: "title" }, "手动管理入口"), h("span", { key: "state", className: "dpe-runtime-note" }, entrySummary)]),
            h("div", { key: "entries" }, rows.map(function (row) {
              var management = (data.capabilities.management || []).find(function (item) { return item.id === row.id; });
              return rowLine(row, management, busy, function (id, enabled) { save({ action: "entry", id: id, enabled: enabled }, false); });
            })),
            h("div", { key: "scope", className: "dpe-runtime-note" }, "入口开关即时保存到当前 Profile。"),
            pending ? h("div", { key: "pending", className: "dpe-runtime-note" }, pending.configurationNote) : null,
          ]),
          h("details", { key: "diagnostics", className: "dpe-page-block dpe-runtime-details" }, [
            h("summary", { key: "summary" }, [h("span", { key: "title" }, "诊断详情"), h("span", { key: "state", className: "dpe-runtime-note", style: { flex: 1 } }, diagnosticSummary)]),
            h("div", { key: "body", className: "dpe-runtime-diagnostics" }, [
              features.length ? h("section", { key: "features" }, [h("h4", { key: "title" }, "功能检查"), features.map(function (feature, index) {
                var labels = { active: "已挂载", disabled: "已关闭", conflict: "功能冲突", unavailable: "不可用", unsupported: "不支持", unknown: "待核对" };
                return h("div", { key: feature.id + index, className: "dpe-runtime-diagnostic" }, [h(Tag, { key: "tag", tone: feature.status === "conflict" ? "warning" : "neutral" }, feature.name + " · " + (labels[feature.status] || "未知")), h("span", { key: "reason", className: "dpe-runtime-note" }, feature.reason)]);
              })]) : null,
              h("section", { key: "patch" }, [
                h("h4", { key: "title" }, "强模式与宿主补丁"),
                h("div", { key: "boundary", className: "dpe-runtime-note" }, "强模式入口的启停不会自动应用或回滚补丁。"),
                strong ? h("div", { key: "strong", className: "dpe-runtime-note" }, strong.message) : null,
                patch.ok === false ? h("div", { key: "unavailable", className: "dpe-runtime-note" }, "宿主补丁暂不可用：" + (patch.reason || "无法生成补丁计划。")) : null,
                patch.hostVersion ? h("div", { key: "host", className: "dpe-runtime-note" }, "宿主版本：" + patch.hostVersion) : null,
                (patch.patches || []).filter(function (item) { return item.reason; }).map(function (item) { return h("div", { key: "patch-reason-" + item.id, className: "dpe-runtime-note" }, "#" + item.id + " · " + item.reason); }),
                Object.keys(patch.tally || {}).length ? h("div", { key: "tally", className: "dpe-runtime-note" }, Object.keys(patch.tally).map(function (key) { return (patchLabels[key] || key) + " " + patch.tally[key]; }).join(" · ")) : null,
                failedChecks.length ? h("div", { key: "check-heading", className: "dpe-runtime-note" }, "需要调整配置") : null,
                failedChecks.map(function (check, index) { return h("div", { key: "check" + index, className: "dpe-runtime-note" }, check.why); }),
              ]),
              data && data.capabilities && data.capabilities.systemPromptUpdate ? h("section", { key: "system-update" }, [
                h("h4", { key: "title" }, "会话提示词更新"),
                h("div", { key: "label", className: "dpe-runtime-note" }, data.capabilities.systemPromptUpdate.label),
                h("div", { key: "detail", className: "dpe-runtime-note" }, data.capabilities.systemPromptUpdate.detail),
                data.capabilities.systemPromptUpdate.source ? h("div", { key: "source", className: "dpe-runtime-note" }, "来源：" + data.capabilities.systemPromptUpdate.source) : null,
                data.capabilities.systemPromptUpdate.provider ? h("div", { key: "model", className: "dpe-runtime-note" }, data.capabilities.systemPromptUpdate.provider + " / " + data.capabilities.systemPromptUpdate.model) : null,
                data.capabilities.systemPromptUpdate.guidance ? h("div", { key: "guidance", className: "dpe-runtime-note" }, data.capabilities.systemPromptUpdate.guidance) : null,
              ]) : null,
              data ? h("section", { key: "session" }, [
                h("h4", { key: "title" }, "会话检查"),
                h("div", { key: "input", className: "dpe-runtime-session" }, [
                  h(Input, { key: "id", "aria-label": "核对会话 ID", placeholder: "填写会话 ID", value: sessionId, disabled: busy, onChange: function (event) { setSessionId(event.target.value); } }),
                  h(Button, { key: "check", variant: "outline", size: "sm", disabled: busy, onClick: load }, "核对会话"),
                ]),
              ]) : null,
              data ? guardDetails(data.capabilities.guardDiagnostics) : null,
              data ? contextDetails(controlsProps) : null,
            ]),
          ]),
        ]);
      }

      return { CapabilitiesBlock: CapabilitiesBlock, installStyles: installStyles };
    }

    exports.create = create;
    return module.exports;
  },
});
