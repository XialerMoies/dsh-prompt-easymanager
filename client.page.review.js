window.__ModuleLoader__.load({
  id: "dsh-prompt-easymanager", chunk: "client.page.review.js",
  factory: (require) => {
    var React = require("react");
    function create(api) {
      var h = React.createElement, Button = api.ui.ActionButton, Selector = api.ui.PresetSelector;
      var labels = { unverified: "待核对", native: "无额外内容", applied: "已装配", partial: "部分装配", unapplied: "未装配", missing: "正文缺失", disabled: "已停用", empty: "正文为空", unselected: "未选用", unsupported: "当前模式不支持" };
      function renderRows(rows) {
        return h("ul", { className: "dpe-review-items" }, rows.map(function (row) {
          var name = row.kind === "rewrite" || row.kind === "exclude" ? api.label(row.name) || row.name : row.name;
          return h("li", { key: row.kind + ":" + row.id }, [
            h("span", { key: "label", title: row.id }, name + (row.kind === "rewrite" ? "（改写）" : row.kind === "exclude" ? "（原生排除）" : "") + " · " + (labels[row.status] || "待核对")),
            row.reason ? h("span", { key: "reason", className: "dpe-review-meta" }, row.reason + (row.action ? " " + row.action : "")) : null,
          ]);
        }));
      }
      function detail(key, title, status, children) {
        return h("details", { key: key, className: "dpe-review-evidence" }, [
          h("summary", { key: "title" }, [h("span", { key: "name" }, title), h("span", { key: "status" }, status)]),
          h("div", { key: "body", className: "dpe-review-evidence-body" }, children),
        ]);
      }
      function renderEvidence(data) {
        var evidence = data.evidence || {}, call = evidence.request || {}, reply = evidence.reply || {};
        var replyLabels = { observed: "已记录回复", pending: "回复中", failed: "调用失败", incomplete: "回复不完整", empty: "无文字回复" };
        return h("div", { key: "evidence" }, [
          detail("assembly", "宿主装配", labels[data.status] || "待核对", [
            h("p", { key: "candidate" }, evidence.assembly && evidence.assembly.note || "尚未取得装配证据。"),
            data.reason ? h("p", { key: "reason" }, data.reason) : null,
            (data.guidance || []).map(function (item, index) { return h("p", { key: "guidance:" + index }, item.reason + " " + item.action); }),
            data.rows && data.rows.length ? renderRows(data.rows) : null,
            data.inactive && data.inactive.length ? h("details", { key: "inactive", className: "dpe-review-record" }, [
              h("summary", { key: "label" }, "未选用的内容（" + data.inactive.length + "）"), renderRows(data.inactive),
            ]) : null,
            evidence.update ? h("details", { key: "update", className: "dpe-review-record" }, [
              h("summary", { key: "label" }, "更新方式：" + evidence.update.label),
              h("p", { key: "detail" }, evidence.update.detail + " " + (evidence.update.guidance || "")),
            ]) : null,
          ]),
          detail("request", "实际调用输入", call.id ? "已记录输入" : "尚无记录", [
            evidence.comparison ? h("p", { key: "comparison", role: "status", title: "仅核对具名段落正文；不含顺序、上下文、工具及网络报文。" }, evidence.comparison.note) : null,
            h("p", { key: "note" }, call.note || "本进程尚无此会话的调用记录。"),
            h("p", { key: "projection" }, call.projection ? call.projection.note : "适配器转换后的请求报文：未观测。"),
            call.updateBoundary && call.updateBoundary.reminderCount > 0 ? h("p", { key: "boundary", role: "status" },
              "本次调用输入含提醒标记" + (call.updateBoundary.systemPresent ? "和 system 消息" : "") + "；无法判断提醒来源或适配器转换，也不证明模型改用新规则。") : null,
            call.at ? h("p", { key: "at" }, "调用 #" + call.id + " · " + new Date(call.at).toLocaleString() + " · " + (call.provider || "未知供应商") + "/" + (call.model || "未知模型") + " · " + (call.status || "未知状态")) : null,
            (call.systems || []).map(function (message, index) { return h("details", { key: "system:" + index, className: "dpe-review-record" }, [
              h("summary", { key: "title" }, "system 消息 " + (index + 1) + " · " + message.chars + " 字符" + (message.truncated ? "（显示已截断）" : "")),
              h("pre", { key: "body" }, message.text),
            ]); }),
          ]),
          detail("reply", "同次调用回复", replyLabels[reply.status] || "尚无记录", [
            h("p", { key: "adherence" }, "模型遵循：未验证。请结合回复与实际产物判断。"),
            reply.text ? h("pre", { key: "reply-text" }, reply.text + (reply.truncated ? "\n（显示已截断）" : ""))
              : h("p", { key: "reply-note" }, replyLabels[reply.status] || "尚未观察到文字回复。"),
          ]),
        ]);
      }
      function ReviewBlock(props) {
        var dataState = React.useState(null), data = dataState[0], setData = dataState[1];
        var sessionState = React.useState(""), session = sessionState[0], setSession = sessionState[1];
        var menuState = React.useState(false), menuOpen = menuState[0], setMenuOpen = menuState[1];
        var busyState = React.useState(false), busy = busyState[0], setBusy = busyState[1];
        var errorState = React.useState(null), error = errorState[0], setError = errorState[1];
        var seq = React.useRef(0), mounted = React.useRef(true), sessionsRef = React.useRef([]), lastTarget = React.useRef(null);
        function check(id) {
          var serial = ++seq.current;
          setBusy(true); setError(null); setData(null);
          return fetch(api.route.ROUTE_STATE + "?review=1" + (id ? "&session=" + encodeURIComponent(id) : "") + (props.editedPreset ? "&preset=" + encodeURIComponent(props.editedPreset.id) : ""))
            .then(function (response) { return response.json().then(function (json) { if (!response.ok || json.ok === false) throw new Error(json.error || "HTTP " + response.status); return json; }); })
            .then(function (json) { if (mounted.current && seq.current === serial) { sessionsRef.current = json.sessions || []; setData(json); } })
            .catch(function (e) { if (mounted.current && seq.current === serial) setError(e.message); })
            .then(function () { if (mounted.current && seq.current === serial) setBusy(false); });
        }
        React.useEffect(function () { mounted.current = true; return function () { mounted.current = false; ++seq.current; }; }, []);
        React.useEffect(function () {
          var id = props.target && props.target !== lastTarget.current ? props.target.sessionId || "" : session;
          lastTarget.current = props.target;
          setSession(id);
          if (props.active !== false) check(id);
          else { ++seq.current; setBusy(false); setData(function (previous) { return previous && previous.sessionId ? Object.assign({}, previous, { outdated: true }) : previous; }); }
        }, [props.target, props.active, props.editedPreset && props.editedPreset.id, props.revision, props.sections, props.library, props.globalEnabled]);
        var sessions = sessionsRef.current;
        if (session && !sessions.some(function (s) { return s.id === session; })) sessions = sessions.concat([{ id: session }]);
        var evidence = data && data.evidence || {}, call = evidence.request || {}, savedConfig = evidence.savedConfig || {};
        var current = data && data.sessionId && !data.outdated && !busy;
        function field(key, label, value, meta) { return [h("dt", { key: key + "-label" }, label), h("dd", { key: key }, [value, meta ? h("span", { key: "meta", className: "dpe-review-meta" }, meta) : null])]; }
        return h("section", { className: "dpe-review", "aria-label": "会话生效检查" }, [
          h("div", { key: "picker", className: "dpe-review-toolbar" }, [
            h(Selector, { key: "session", open: menuOpen, onOpenChange: setMenuOpen, selectedId: session,
              label: (sessions.find(function (s) { return s.id === session; }) || {}).name || (session ? "所选会话" : "选择会话"), "aria-label": "核对会话", portal: true, closeOnSelect: true,
              items: sessions.map(function (s) { return { id: s.id, label: (s.name || "未命名会话") + " · " + s.id.replace(/^session-/, "").slice(0, 8) }; }),
              onSelect: function (id) { setSession(id); setMenuOpen(false); check(id); } }),
            h(Button, { key: "refresh", variant: "outline", disabled: busy, onClick: function () { check(session); } }, busy ? "核对中…" : "重新核对"),
          ]),
          h("p", { key: "scope", className: "dpe-review-hint" }, "只读检查，不发送模型消息。"),
          error ? h("p", { key: "error", role: "alert", className: "dpe-page-error" }, error) : null,
          props.dirty ? h("p", { key: "draft", className: "dpe-review-alert", role: "status" }, "预设或提示词有未保存修改" + (props.draftName ? "：" + props.draftName : "") + "。检查仅使用已保存内容。") : null,
          data && data.outdated ? h("p", { key: "outdated", role: "status", className: "dpe-review-alert" }, "配置已变化，请重新核对。") : null,
          !session && !busy && !error ? h("p", { key: "empty", className: "dpe-review-hint" }, sessions.length ? "选择要检查的会话。" : "暂无已打开的会话，请先打开一个会话后重新核对。") : null,
          current ? h("div", { key: "result" }, [
            h("dl", { key: "summary", className: "dpe-review-summary", "aria-label": "检查结果" }, [
              field("preset", "当前预设", data.presetId ? data.presetName : "DSH默认提示词", data.source === "session" ? "会话指定" : data.source === "global" ? "跟随全局" : "未使用插件预设"),
              field("draft-state", "本页草稿", props.dirty ? "有未保存修改" : "无未保存修改"),
              field("assembly-state", "当前装配", labels[data.status] || "待核对", data.counts && data.counts.total ? data.counts.applied + "/" + data.counts.total + " 项已装配" : null),
              field("call-state", "最近调用", call.id ? savedConfig.note || "此调用未记录配置版本" : "尚无调用记录", call.at ? new Date(call.at).toLocaleString() : "本进程尚未记录此会话的调用"),
            ]),
            evidence.comparison && evidence.comparison.status === "different-model" ? h("p", { key: "model", role: "status", className: "dpe-review-alert" }, evidence.comparison.note) : null,
            renderEvidence(data),
            data.checkedAt ? h("p", { key: "time", className: "dpe-review-meta" }, "核对于 " + new Date(data.checkedAt).toLocaleString()) : null,
          ]) : null,
        ]);
      }
      return { ReviewBlock: ReviewBlock };
    }
    return { create: create };
  },
});
