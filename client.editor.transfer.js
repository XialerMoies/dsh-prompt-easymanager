// Preset transfer preview and results. Uses DSH primitives; never renders imported HTML.
window.__ModuleLoader__.load({
  id: "dsh-prompt-easymanager",
  chunk: "client.editor.transfer.js",
  factory: (require) => {
    var react = require("react");
    function create(api) {
      var Input = api.ui.Input;
      var Menu = api.ui.Menu;
      var ActionButton = api.ui.ActionButton;
      var Checkbox = api.ui.Checkbox;
      var DisclosureRow = api.ui.DisclosureRow;
      var DETAILS = api.style.CARD_DETAILS;
      var HINT = api.style.STATUS_LINE;
      var PRE = Object.assign({}, api.style.PRE, { maxHeight: "220px", overflow: "auto", whiteSpace: "pre-wrap", overflowWrap: "anywhere", minWidth: 0 });
      var ACTIONS = { display: "flex", flexWrap: "wrap", justifyContent: "flex-end", gap: "8px", marginTop: "10px" };
      var LABELS = { new: "新增", rename: "另存副本", reuse: "复用本地", skip: "跳过", overwrite: "覆盖本地" };

      function ContentItem(props) {
        var openSt = react.useState(false);
        var menuSt = react.useState(false);
        var row = props.row;
        var title = props.kind === "prompts" ? row.name + " · " + row.id : row.name;
        var allowed = row.options;
        var children = [
          react.createElement("div", { key: "action", style: HINT }, "处理方式：" + LABELS[row.action] + (row.targetId && row.targetId !== row.id ? " → " + row.targetId : "")),
          props.kind === "prompts" ? react.createElement("div", { key: "meta", style: HINT }, "模式 " + row.incoming.mode + " · 分类 " + row.incoming.category + " · " + (row.incoming.position === "head" ? "系统提示词头部" : row.incoming.position === "tail" ? "系统提示词尾部" : "order " + row.incoming.order)) : null,
          react.createElement("div", { key: "incomingLabel", style: HINT }, "文件中的正文"),
          react.createElement("pre", { key: "incoming", style: PRE }, row.incoming.text || "（空正文）"),
          row.conflict ? react.createElement("div", { key: "localLabel", style: HINT }, "本地正文") : null,
          row.conflict ? react.createElement("pre", { key: "local", style: PRE }, row.local.text || "（空正文）") : null,
          row.affectedPresets.length ? react.createElement("div", { key: "affected", style: HINT }, "引用该内容的现有预设：" + row.affectedPresets.map(function (p) { return p.name + (p.active ? "（正在使用）" : ""); }).join("、")) : null,
        ];
        return react.createElement("div", { style: { minWidth: 0, marginTop: "8px" } }, [
          react.createElement(DisclosureRow, { key: "content", open: openSt[0], expandable: true, expandOnRowClick: true, onToggle: function () { openSt[1](!openSt[0]); }, title: title + " · " + LABELS[row.action], collapsedContent: null }, children),
          allowed.length > 1 ? react.createElement(Menu, {
            key: "choice", items: allowed.map(function (value) { return { id: value, label: LABELS[value] }; }),
            open: menuSt[0], selectedId: row.action, portal: true,
            anchor: react.createElement(ActionButton, { variant: "outline", disabled: props.busy, "aria-label": "处理冲突：" + title, onClick: function () { menuSt[1](!menuSt[0]); } }, LABELS[row.action]),
            onSelect: function (value) { menuSt[1](false); props.onChoice(props.kind, props.kind === "prompts" ? row.id : row.name, value); },
            onClose: function () { menuSt[1](false); },
          }) : null,
        ]);
      }

      function ImportPanel(props) {
        var ackSt = react.useState(false);
        var preview = props.preview;
        var data = preview && preview.data;
        if (!data) return null;
        var needsAcknowledgement = data.requiresAcknowledgement;
        var updateChoice = function (kind, id, value) {
          var choices = { prompts: Object.assign({}, preview.choices.prompts), sections: Object.assign({}, preview.choices.sections) };
          choices[kind][id] = value;
          ackSt[1](false);
          props.previewImport(preview.markdown, preview.draftName, choices, preview.source);
        };
        var details = [
          react.createElement("strong", { key: "title" }, preview.source === "template" ? "模板预览" : "导入预览"),
          react.createElement("label", { key: "name", style: { display: "block", marginTop: "8px" } }, ["新预设名称",
            react.createElement(Input, { key: "input", value: preview.draftName, disabled: props.busy, "aria-label": "导入预设名称", onChange: function (event) {
              props.setPreview(Object.assign({}, preview, { draftName: event.target.value, dirty: true })); ackSt[1](false);
            } }),
          ]),
          react.createElement("div", { key: "summary", style: HINT }, "将创建「" + data.name + "」；" + (data.personalPrompts == null ? data.prompts : data.personalPrompts) + " 条个人提示词、" + data.rewrites + " 段系统改写" + (data.hasControls ? "，含常用设置" + (data.managedBodies ? "（" + data.managedBodies + " 段配套正文）" : "") : "") + "。" + (preview.source === "template" ? "创建后不自动启用。" : "导入后不自动启用。")),
          react.createElement("div", { key: "conflicts", style: HINT }, "内容冲突：" + data.promptRows.concat(data.sectionRows).filter(function (row) { return row.conflict; }).length + " 项"),
          data.promptRows.filter(function (row) { return row.conflict; }).map(function (row) { return react.createElement(ContentItem, { key: "prompt-" + row.id, row: row, kind: "prompts", busy: props.busy, onChoice: updateChoice }); }),
          data.sectionRows.filter(function (row) { return row.conflict; }).map(function (row) { return react.createElement(ContentItem, { key: "section-" + row.name, row: row, kind: "sections", busy: props.busy, onChoice: updateChoice }); }),
          react.createElement("details", { key: "details", style: { marginTop: 12, minWidth: 0 } }, [
            react.createElement("summary", { key: "summary", style: { cursor: "pointer", fontSize: 13 } }, "内容与兼容性详情"),
            data.note ? react.createElement("div", { key: "note", style: HINT }, data.note) : null,
            react.createElement("div", { key: "version", style: HINT }, "文件格式 " + data.formatVersion + " · 来源 DSH " + (data.dshVersion || "未记录")),
            data.warnings.map(function (warning, index) { return react.createElement("div", { key: "warning-" + index, style: HINT }, warning); }),
            react.createElement("div", { key: "sections", style: HINT }, "选用的系统改写：" + (data.selection.listed.join("、") || "无") + "；排除原生段落：" + (data.selection.excluded.join("、") || "无")),
            data.promptRows.filter(function (row) { return !row.conflict; }).map(function (row) { return react.createElement(ContentItem, { key: "prompt-" + row.id, row: row, kind: "prompts", busy: props.busy, onChoice: updateChoice }); }),
            data.sectionRows.filter(function (row) { return !row.conflict; }).map(function (row) { return react.createElement(ContentItem, { key: "section-" + row.name, row: row, kind: "sections", busy: props.busy, onChoice: updateChoice }); }),
          ]),
          needsAcknowledgement ? react.createElement("p", { key: "overwrite-warning", role: "alert", style: HINT }, "将修改共享正文，可能影响正在使用这些内容的预设。请先核对正文和引用范围。") : null,
          needsAcknowledgement ? react.createElement(Checkbox, { key: "ack", checked: ackSt[0], disabled: props.busy, label: "我已核对共享正文变化及受影响的预设", onChange: function (checked) { ackSt[1](checked); } }) : null,
          react.createElement("div", { key: "actions", style: ACTIONS }, [
            preview.dirty ? react.createElement(ActionButton, { key: "update", variant: "outline", disabled: props.busy, onClick: function () { props.previewImport(preview.markdown, preview.draftName, preview.choices, preview.source); } }, "更新预览") : null,
            react.createElement(ActionButton, { key: "import", variant: "primary", disabled: props.busy || preview.dirty || (needsAcknowledgement && !ackSt[0]), onClick: function () { props.commitImport(preview, ackSt[0]); } }, props.busy ? "处理中…" : preview.source === "template" ? "创建预设" : "导入"),
            react.createElement(ActionButton, { key: "cancel", variant: "outline", disabled: props.busy, onClick: props.cancelImport }, "取消"),
          ]),
        ];
        return react.createElement("div", { style: DETAILS, "aria-busy": props.busy }, details);
      }

      function TransferStatus(props) {
        var children = [];
        if (props.error) children.push(react.createElement("div", { key: "error", role: "alert", style: HINT }, "操作失败：" + props.error));
        if (props.result) {
          var result = props.result;
          children.push(react.createElement("span", { key: "success", role: "status" }, (result.source === "template" ? "已创建「" : "已导入「") + result.name + "」"));
          var details = [];
          if (result.result.preset.renamed) details.push(react.createElement("div", { key: "renamed", style: HINT }, "预设名称：" + result.result.preset.originalName + " → " + result.name));
          result.result.prompts.forEach(function (row) { details.push(react.createElement("div", { key: "p-" + row.id, style: HINT }, row.name + "：" + LABELS[row.action] + (row.id !== row.targetId ? "（" + row.id + " → " + row.targetId + "）" : ""))); });
          result.result.sections.forEach(function (row) { details.push(react.createElement("div", { key: "s-" + row.name, style: HINT }, row.name + "：" + LABELS[row.action])); });
          children.push(react.createElement("details", { key: "details" }, [react.createElement("summary", { key: "summary", style: { cursor: "pointer" } }, "查看结果"), details]));
          if (result.warning) children.push(react.createElement("div", { key: "warning", role: "status", style: HINT }, result.warning));
        }
        if (!children.length) return null;
        children.push(react.createElement(ActionButton, { key: "close", variant: "ghost", onClick: props.clearStatus }, "关闭提示"));
        return react.createElement("div", { style: Object.assign({}, HINT, { display: "flex", flexWrap: "wrap", alignItems: "center", gap: "8px 16px", marginTop: 12, minWidth: 0 }) }, children);
      }
      return { ImportPanel: ImportPanel, TransferStatus: TransferStatus, installStyles: function () {} };
    }
    return { create: create };
  },
});
