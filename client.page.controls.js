// Settings stage a preset draft. Saved library bodies are the runtime source.
window.__ModuleLoader__.load({
  id: "dsh-prompt-easymanager", chunk: "client.page.controls.js",
  factory: (require) => {
    var React = require("react");
    function create(api) {
      var h = React.createElement, Button = api.ui.ActionButton, Checkbox = api.ui.Checkbox;
      var Input = api.ui.Input, Modal = api.ui.Modal;
      var ROW = { display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" };
      var HINT = api.style.STATUS_LINE;
      var fields = [
        ["proactive", "主动推进", "目标和权限明确时，继续完成工作，减少重复确认。"],
        ["resultFirst", "结果优先", "先给结论或交付物，再说明依据和限制。"],
        ["resolveObstacles", "遇到困难继续处理", "先查证、再尝试可行方案；缺少必要信息时说明阻碍。"],
        ["continuity", "保持任务连续性", "后续回合沿用已确认的目标、约束和未完成事项。"],
        ["verify", "交付前核验", "核对完成情况和验证证据，说明无法验证的部分。"],
      ];
      function ControlsBlock(props) {
        var m = props.model, value = m.controlsValue();
        var compareState = React.useState(null), compare = compareState[0], setCompare = compareState[1];
        var requestRef = React.useRef(0), mounted = React.useRef(true);
        React.useEffect(function () { mounted.current = true; return function () { mounted.current = false; ++requestRef.current; }; }, []);
        React.useEffect(function () { ++requestRef.current; setCompare(null); }, [m.editingPresetId]);
        if (!value) return h("p", { style: HINT }, "正在读取预设设置…");
        var custom = value.mode === "custom", disabled = !!value.unknown || custom || m.presetsBusy;
        function button(text, click, extra) { return h(Button, Object.assign({ variant: "outline", onClick: click }, extra), text); }
        function option(key, title, help) {
          return h("div", { key: key, className: "dpe-control-option" }, [
            h(Checkbox, { key: "check", checked: value.options[key] === true, disabled: disabled, label: title, onChange: function (next) { var patch = {}; patch[key] = next === true; m.stageControls({ options: patch }); } }),
            h("span", { key: "help", className: "dpe-control-help" }, help),
          ]);
        }
        function textField(key, title, maxLength, rows, placeholder) {
          var common = { value: value.options[key], disabled: disabled, maxLength: maxLength, "aria-label": title, placeholder: placeholder,
            onChange: function (event) { var patch = {}; patch[key] = event.target.value; m.stageControls({ options: patch }); } };
          return h("label", { key: key, className: "dpe-control-field" }, [title,
            rows ? h("textarea", Object.assign({}, common, { rows: rows, style: Object.assign({}, api.style.FORM_TEXTAREA, { minHeight: 64 }) })) : h(Input, common),
          ]);
        }
        function restore() {
          var seq = ++requestRef.current;
          setCompare({ pending: true });
          m.previewControls(value.options).then(function (data) {
            if (mounted.current && seq === requestRef.current) setCompare({ text: data.text, current: value.text, value: value });
          }).catch(function (error) { if (mounted.current && seq === requestRef.current) setCompare({ error: error.message }); });
        }
        function preview(text, title) {
          return h("section", { key: title, style: { minWidth: 0 } }, [h("div", { key: "title", style: Object.assign({}, HINT, { marginBottom: 8 }) }, title),
            h("pre", { key: "text", style: Object.assign({}, api.style.PRE, { maxHeight: 320, overflowWrap: "anywhere" }) }, text || "（无正文）")]);
        }
        var body = value.text || { head: "", tail: "" };
        return h("div", { className: "dpe-controls" }, [
          h("div", { key: "enabled", className: "dpe-control-option" }, [
            h(Checkbox, { key: "check", label: "使用常用设置", checked: value.enabled !== false, disabled: !!value.unknown || m.presetsBusy, onChange: function (next) { m.stageControls({ enabled: next === true }); } }),
            h("span", { key: "help", className: "dpe-control-help" }, "保存预设后生效。关闭时保留以下设置和正文。"),
          ]),
          value.partial ? h("p", { key: "partial", style: HINT }, "此预设只选用了部分常用设置正文。保存常用设置后将统一使用。") : null,
          custom || value.unknown ? h("div", { key: "status", className: "dpe-settings-status", role: "status" }, value.unknown ? value.reason : "当前使用自定义正文，选项只读。可在下方高级编辑中恢复按选项生成。") : null,
          custom && value.reason ? h("p", { key: "reason", style: HINT }, value.reason) : null,
          h("section", { key: "work", className: "dpe-controls-group" }, [h("h3", { key: "title" }, "工作方式"),
            h("div", { key: "options", className: "dpe-controls-options" }, fields.map(function (f) { return option(f[0], f[1], f[2]); })),
          ]),
          h("section", { key: "identity", className: "dpe-controls-group" }, [h("h3", { key: "title" }, "角色与表达"),
            h("div", { key: "fields", className: "dpe-controls-fields" }, [textField("role", "工作角色", 2000, 2, "例如：项目代码审阅者"), textField("address", "对我的称呼", 100, 0, "留空使用默认称呼")]),
            h("div", { key: "options", className: "dpe-controls-options" }, [
              option("concise", "简洁表达", "减少铺垫，保留必要细节。"),
              option("reduceIntro", "减少重复自我介绍", "减少无关身份说明，保留真实来源和能力。"),
            ]),
            h("div", { key: "extra", className: "dpe-controls-extra" }, textField("extra", "补充约定", 4000, 2, "可选，补充表达或协作习惯")),
          ]),
          value.error ? h("p", { key: "error", role: "alert", className: "dpe-page-error" }, value.error) : null,
          h("details", { key: "body", className: "dpe-controls-body" }, [
            h("summary", { key: "summary", style: { fontSize: 13, cursor: "pointer" } }, "高级编辑：头尾正文"),
            value.legacy ? h("p", { key: "legacy", style: HINT }, "此预设未配置常用设置。修改选项会新增正文，可在选择提示词中核对原有内容。") : null,
            value.pending ? h("p", { key: "pending", style: HINT }, "正在更新正文预览…") : null,
            custom && !value.unknown ? ["head", "tail"].map(function (position) { return h("label", { key: position, style: { display: "block", marginTop: 12, fontSize: 13 } }, [position === "head" ? "头部正文" : "尾部正文",
              h("textarea", { key: "text", value: body[position], maxLength: 100000, rows: 8, disabled: m.presetsBusy, "aria-label": position === "head" ? "自定义头部正文" : "自定义尾部正文", style: Object.assign({}, api.style.FORM_TEXTAREA, { marginTop: 8 }), onChange: function (event) { var text = Object.assign({}, body); text[position] = event.target.value; m.stageControls({ mode: "custom", text: text }); } })]); })
              : h("div", { key: "preview", className: "dpe-page-grid", style: { marginTop: 12 } }, [preview(body.head, "头部正文"), preview(body.tail, "尾部正文")]),
            !value.unknown ? h("div", { key: "actions", style: Object.assign({}, ROW, { justifyContent: "flex-end", marginTop: 16 }) }, [
              custom ? button("恢复按选项生成…", restore, { disabled: m.presetsBusy }) : button("自定义正文", function () { m.stageControls({ mode: "custom", text: body }); }, { disabled: value.pending || !!value.error || m.presetsBusy }),
            ]) : null,
          ]),
          compare ? h(Modal, { key: "compare", open: true, title: "恢复按选项生成", onClose: function () { ++requestRef.current; setCompare(null); } }, [
            h("p", { key: "hint", style: HINT }, "核对当前正文与生成结果。确认只替换草稿，仍需保存预设。"),
            compare.pending ? h("p", { key: "pending", style: HINT }, "正在生成对照…") : null,
            compare.error ? h("p", { key: "error", role: "alert" }, compare.error) : null,
            compare.text ? h("div", { key: "comparison", className: "dpe-page-grid" }, [preview([compare.current.head, compare.current.tail].filter(Boolean).join("\n\n"), "当前正文"), preview([compare.text.head, compare.text.tail].filter(Boolean).join("\n\n"), "按选项生成后")]) : null,
            h("div", { key: "actions", style: Object.assign({}, ROW, { justifyContent: "flex-end", marginTop: 16 }) }, [
              button("使用生成结果", function () { m.stageControls({ mode: "generated", options: compare.value.options }); setCompare(null); }, { disabled: !compare.text, variant: "primary" }),
              button("取消", function () { ++requestRef.current; setCompare(null); }),
            ]),
          ]) : null,
        ]);
      }
      return { ControlsBlock: ControlsBlock };
    }
    return { create: create };
  },
});
