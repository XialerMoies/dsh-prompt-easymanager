window.__ModuleLoader__.load({
  id: "dsh-prompt-easymanager", chunk: "client.page.review.js",
  factory: (require) => {
    var React = require("react");
    function create(api) {
      var h = React.createElement, Button = api.ui.ActionButton, Selector = api.ui.PresetSelector;
      var ROW = { display: "flex", alignItems: "center", flexWrap: "wrap", gap: "8px" };
      var labels = { unverified: "待核对", native: "未选择额外内容", applied: "已装配", partial: "部分装配", unapplied: "未装配", missing: "正文缺失", disabled: "已停用", empty: "正文为空", unselected: "未选用", unsupported: "当前模式不支持" };
      function renderRows(rows) {
        return h("ul", { style: { paddingLeft: 20, fontSize: 13, lineHeight: 1.8 } }, rows.map(function (row) {
          var name = row.kind === "rewrite" || row.kind === "exclude" ? api.label(row.name) || row.name : row.name;
          return h("li", { key: row.kind + ":" + row.id }, [
            h("span", { key: "label", title: row.id }, name + (row.kind === "rewrite" ? "（改写）" : row.kind === "exclude" ? "（原生排除）" : "") + " · " + (labels[row.status] || "待核对")),
            row.reason ? h("div", { key: "reason", style: api.style.STATUS_LINE }, row.reason + (row.action ? " " + row.action : "")) : null,
          ]);
        }));
      }
      function renderEvidence(evidence) {
        if (!evidence) return null;
        var call = evidence.request || {}, reply = evidence.reply || {};
        return h("div", { key: "evidence", style: { marginTop: 16 } }, [
          h("h4", { key: "assembly" }, "1. 宿主装配"),
          h("p", { key: "candidate", style: api.style.STATUS_LINE }, evidence.assembly.note),
          evidence.update ? h("details", { key: "update", style: api.style.STATUS_LINE }, [
            h("summary", { key: "label" }, "更新方式：" + evidence.update.label),
            h("p", { key: "detail" }, evidence.update.detail + " " + (evidence.update.guidance || "")),
          ]) : null,
          h("h4", { key: "request" }, "2. 实际调用输入"),
          evidence.comparison ? h("p", { key: "comparison", role: "status", title: "仅核对具名段落正文；不含顺序、上下文、工具及网络报文。", style: api.style.STATUS_LINE }, evidence.comparison.note) : null,
          h("p", { key: "note", style: api.style.STATUS_LINE }, call.note),
          h("p", { key: "projection", style: api.style.STATUS_LINE }, call.projection ? call.projection.note : "适配器转换后的请求报文：未观测。"),
          call.updateBoundary && call.updateBoundary.reminderCount > 0 ? h("p", { key: "boundary", role: "status", style: api.style.STATUS_LINE },
            "本次调用输入含提醒标记" + (call.updateBoundary.systemPresent ? "和 system 消息" : "") + "；仅凭标记无法判断提醒来源或是否经过适配器转换，也不能保证模型改用新规则。要从首轮使用当前配置，请新建会话。") : null,
          call.at ? h("p", { key: "historical", style: api.style.STATUS_LINE }, "这是上一次调用的记录；保存后的修改需在下一次调用后核对。") : null,
          call.at ? h("p", { key: "at", style: api.style.STATUS_LINE }, "最近调用 #" + call.id + " · " + new Date(call.at).toLocaleString() + " · " + call.provider + "/" + call.model + " · " + call.status) : null,
          (call.systems || []).map(function (message, index) { return h("details", { key: "system:" + index }, [
            h("summary", { key: "title" }, "system 消息 " + (index + 1) + " · " + message.chars + " 字符" + (message.truncated ? "（显示已截断）" : "")),
            h("pre", { key: "body", style: api.style.PRE }, message.text),
          ]); }),
          h("h4", { key: "reply" }, "3. 同次调用回复"),
          h("p", { key: "reply-note", style: api.style.STATUS_LINE }, reply.status === "observed" ? "已观察到文字回复。" : "未观察到完整文字回复，或调用尚未完成。"),
          h("p", { key: "adherence", style: api.style.STATUS_LINE }, "模型遵循：未验证。"),
          reply.text ? h("pre", { key: "reply-text", style: api.style.PRE }, reply.text + (reply.truncated ? "\n（显示已截断）" : "")) : null,
        ]);
      }
      function ReviewBlock(props) {
        var dataState = React.useState(null), data = dataState[0], setData = dataState[1];
        var sessionState = React.useState(""), session = sessionState[0], setSession = sessionState[1];
        var menuState = React.useState(false), menuOpen = menuState[0], setMenuOpen = menuState[1];
        var busyState = React.useState(false), busy = busyState[0], setBusy = busyState[1];
        var errorState = React.useState(null), error = errorState[0], setError = errorState[1];
        var seq = React.useRef(0), mounted = React.useRef(true), sessionsRef = React.useRef([]);
        function request(url, body) {
          return fetch(url, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {})
            .then(function (response) { return response.json().then(function (json) { if (!response.ok || json.ok === false) throw new Error(json.error || "HTTP " + response.status); return json; }); });
        }
        function check(id) {
          var serial = ++seq.current;
          setBusy(true); setError(null); setData(null);
          return request(api.route.ROUTE_STATE + "?review=1" + (id ? "&session=" + encodeURIComponent(id) : "") + (props.editedPreset ? "&preset=" + encodeURIComponent(props.editedPreset.id) : ""))
            .then(function (json) { if (mounted.current && seq.current === serial) { sessionsRef.current = json.sessions || []; setData(json); } })
            .catch(function (e) { if (mounted.current && seq.current === serial) setError(e.message); })
            .then(function () { if (mounted.current && seq.current === serial) setBusy(false); });
        }
        React.useEffect(function () { mounted.current = true; var id = props.target && props.target.sessionId || ""; setSession(id); check(id); return function () { mounted.current = false; ++seq.current; }; }, [props.target]);
        React.useEffect(function () { if (session) check(session); }, [props.editedPreset && props.editedPreset.id]);
        React.useEffect(function () { setData(function (previous) { return previous && previous.sessionId ? Object.assign({}, previous, { outdated: true }) : previous; }); }, [props.revision, props.sections, props.library, props.globalEnabled]);
        function assign(kind) {
          if (busy || !session) return;
          setBusy(true); setError(null); setData(function (previous) { return previous ? Object.assign({}, previous, { outdated: true }) : previous; });
          var body = { sessionId: session };
          if (kind === "follow") body.follow = true;
          else body.presetId = kind === "native" ? null : props.editedPreset.id;
          request(api.route.ROUTE_ASSIGN, body).then(function () { if (mounted.current) return check(session); })
            .catch(function (e) { if (mounted.current) { setError(e.message); setBusy(false); } });
        }
        var sessions = sessionsRef.current;
        if (session && !sessions.some(function (s) { return s.id === session; })) sessions = sessions.concat([{ id: session }]);
        return h("section", { className: "dpe-page-block" }, [
          h("h3", { key: "heading" }, "会话使用与装配核对"),
          h("p", { key: "scope" }, "选择明确的会话，核对已保存内容在当前宿主中的装配结果。不发送模型消息；装配成功不代表模型输出效果。"),
          h("div", { key: "picker", style: ROW }, [
            h(Selector, { key: "session", open: menuOpen, onOpenChange: setMenuOpen, selectedId: session,
              label: (sessions.find(function (s) { return s.id === session; }) || {}).name || (session ? "所选会话" : "选择已打开的会话"), "aria-label": "核对会话", portal: true, closeOnSelect: true,
              items: sessions.map(function (s) { return { id: s.id, label: (s.name || "未命名会话") + " · " + s.id.replace(/^session-/, "").slice(0, 8) }; }),
              onSelect: function (id) { setSession(id); setMenuOpen(false); check(id); } }),
            h(Button, { key: "refresh", variant: "outline", disabled: busy, onClick: function () { check(session); } }, busy ? "核对中…" : "重新核对"),
          ]),
          error ? h("p", { key: "error", role: "alert", className: "dpe-page-error" }, error) : null,
          props.dirty ? h("p", { key: "draft", style: api.style.STATUS_LINE }, "预设有未保存修改。以下按已保存内容核对；修改后请保存，切换使用范围请点击「保存并应用」。") : null,
          data ? h("div", { key: "result", style: { marginTop: 16 } }, [
            h("div", { key: "status", role: "status" }, data.outdated ? "内容已变化，请重新核对" : labels[data.status] || "待核对"),
            data.presetName ? h("p", { key: "preset" }, "当前绑定：" + data.presetName + " · " + (data.source === "session" ? "会话指定" : data.source === "global" ? "跟随全局" : "原生")) : null,
            data.reason ? h("p", { key: "reason" }, data.reason) : null,
            !data.outdated ? (data.guidance || []).map(function (item, index) { return h("p", { key: "guidance:" + index, style: api.style.STATUS_LINE }, item.reason + " " + item.action); }) : null,
            !data.outdated && data.sessionId ? h("div", { key: "time", style: api.style.STATUS_LINE }, "核对时间：" + new Date(data.checkedAt).toLocaleString()) : null,
            !data.outdated && data.rows && data.rows.length ? h("div", { key: "rows" }, renderRows(data.rows)) : null,
            !data.outdated ? renderEvidence(data.evidence) : null,
            !data.outdated && data.inactive && data.inactive.length ? h("details", { key: "inactive", style: { marginTop: 12 } }, [
              h("summary", { key: "label", style: { cursor: "pointer", fontSize: 13 } }, "未选用的内容（" + data.inactive.length + "）"), renderRows(data.inactive),
            ]) : null,
          ]) : null,
          session ? h("details", { key: "apply", style: { marginTop: 16 } }, [h("summary", { key: "title", style: { cursor: "pointer", fontSize: 13 } }, "更改会话使用范围"), h("div", { key: "actions", style: Object.assign({}, ROW, { marginTop: 12 }) }, [
            h(Button, { key: "follow", variant: "outline", disabled: busy || !session, onClick: function () { assign("follow"); } }, "跟随全局"),
            h(Button, { key: "native", variant: "outline", disabled: busy || !session, onClick: function () { assign("native"); } }, "此会话恢复原生"),
          ])]) : null,
        ]);
      }
      return { ReviewBlock: ReviewBlock };
    }
    return { create: create };
  },
});
