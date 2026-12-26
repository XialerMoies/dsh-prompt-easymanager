// Standalone management page. The editor model stays mounted across regions.
window.__ModuleLoader__.load({
  id: "dsh-prompt-easymanager",
  chunk: "client.page.js",
  factory: (require) => {
    var React = require("react");
    function create(api) {
      var h = React.createElement;
      var Button = api.ui.ActionButton, Modal = api.ui.Modal, Input = api.ui.Input;
      var ROW = { display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" };
      var HINT = api.style.STATUS_LINE;
      var lastRegion = "overview", lastPane = "library";
      var unloadHandler = null;
      var regions = [["overview", "预设"], ["prompts", "提示词库"], ["runtime", "运行设置"]];
      function normalize(value) {
        var s = value || {};
        return JSON.stringify([s.listed || [], s.excluded || [], Object.keys(s.sections || {}).sort().map(function (key) { return [key, s.sections[key]]; }), s.known || []]);
      }
      function isDirty(m) {
        var base = m.presetBaselineRef && m.presetBaselineRef.current;
        if (m.presetName === "__new_preset__" || m.controlsDraft) return true;
        if (!base) return false;
        return JSON.stringify(m.presetDraft || []) !== JSON.stringify(base.prompts || []) ||
          normalize(m.presetSelection) !== normalize(base.selection) ||
          !!(m.renaming && m.renameDraft.trim() !== (base.name || ""));
      }
      function installStyles() {
        if (typeof document === "undefined" || !document.head || document.getElementById("dpe-management-style")) return;
        var style = document.createElement("style");
        style.id = "dpe-management-style";
        style.textContent = `
          .dpe-page{height:100%;min-height:0;display:flex;flex-direction:column;overflow:hidden;color:var(--dsw-alias-label-primary);box-sizing:border-box}
          .dpe-page-inner{box-sizing:border-box;width:100%;max-width:944px;margin:0 auto;padding:24px 32px;display:flex;flex-direction:column;gap:16px;flex:1;min-height:0;overflow:auto}
          .dpe-page-title{margin:0;font-size:21px;font-weight:600;line-height:1.4}
          .dpe-page-heading{display:flex;align-items:center;justify-content:space-between;gap:16px}
          .dpe-page-nav{display:flex;gap:16px;border-bottom:1px solid var(--dsw-alias-border-l2);padding-bottom:10px}
          .dpe-page-nav button[aria-selected=true]{background:var(--dsw-alias-interactive-bg-hover)}
          .dpe-page-toolbar[hidden],.dpe-page-region[hidden],.dpe-page-pane[hidden],.dpe-page-footer[hidden]{display:none}
          .dpe-page-toolbar,.dpe-page-region{min-width:0}
          .dpe-page-toolbar>.dpe-preset-toolbar{margin-left:-8px;margin-right:-8px}
          .dpe-page-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:20px}
          .dpe-page-stack{display:flex;flex-direction:column;gap:0;min-width:0}
          .dpe-page-block{padding:16px 0;border:0;border-top:1px solid var(--dsw-alias-border-l2);min-width:0}
          .dpe-page-block h3,.dpe-controls h3{margin:0;font-size:14px;font-weight:600}
          .dpe-page-block p{font-size:13px;line-height:1.6;margin:10px 0;color:var(--dsw-alias-label-secondary)}
          .dpe-settings-status{font-size:12px;line-height:1.6;margin:0 0 14px;color:var(--dsw-alias-label-secondary)}
          .dpe-page-label{font-size:12px;color:var(--dsw-alias-label-tertiary);margin-bottom:8px}
          .dpe-page-error{font-size:13px;color:var(--dsw-alias-state-danger-primary);overflow-wrap:anywhere}
          .dpe-page-disclosure>summary{cursor:pointer;font-size:13px;font-weight:500;list-style-position:inside}
          .dpe-page-disclosure>div{margin-top:18px}
          .dpe-preset-name{display:flex;flex-direction:column;gap:8px;font-size:13px;min-width:0;margin-top:16px}
          .dpe-preset-identity{display:flex;align-items:center;gap:20px;margin-top:14px;min-width:0}
          .dpe-preset-identity .dpe-preset-name{display:grid;grid-template-columns:auto minmax(0,300px);gap:12px;align-items:center;margin:0;flex:1;max-width:390px}
          .dpe-preset-status{font-size:12px;line-height:1.6;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
          .dpe-modal-field{display:flex;flex-direction:column;gap:8px;font-size:13px}
          .dpe-preset-editor-modal{width:min(860px,calc(100vw - 48px));max-width:calc(100vw - 48px)}
          .dpe-preset-transfer-modal{width:min(560px,calc(100vw - 32px));max-width:calc(100vw - 32px)}
          .dpe-new-preset-editor{display:flex;flex-direction:column;gap:16px;width:100%;min-width:0}
          .dpe-new-preset-body{max-height:min(66vh,720px);overflow:auto;padding-right:4px}
          .dpe-new-preset-body .dpe-page-stack{gap:0}
          .dpe-preset-summary{width:100%;max-width:none}
          .dpe-preset-summary-card{border:1px solid var(--dsw-alias-border-l2);border-radius:8px;padding:14px 16px;background:var(--dsw-alias-background-secondary)}
          .dpe-preset-summary-row{display:grid;grid-template-columns:minmax(180px,1fr) minmax(160px,auto) auto;align-items:center;gap:20px}
          .dpe-preset-summary-label{font-size:12px;color:var(--dsw-alias-label-tertiary);margin-bottom:5px}
          .dpe-preset-summary-name{font-size:15px;font-weight:600;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}
          .dpe-preset-summary-actions{justify-content:flex-end;margin:0}
          .dpe-preset-list{display:flex;flex-direction:column;gap:8px}
          .dpe-preset-list-heading{display:flex;align-items:center;justify-content:space-between;gap:12px}
          .dpe-preset-list-heading h2{margin:0;font-size:15px;font-weight:600}
          .dpe-preset-list-row{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:12px;padding:12px 14px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;min-width:0}
          .dpe-preset-list-row[aria-current=true]{background:var(--dsw-alias-background-secondary)}
          .dpe-preset-list-select{display:flex;align-items:center;justify-content:space-between;gap:12px;width:100%;min-width:0;padding:0;border:0;background:none;color:inherit;text-align:left;cursor:pointer}
          .dpe-preset-list-copy{display:flex;flex-direction:column;gap:4px;min-width:0}
          .dpe-preset-list-name{font-size:14px;font-weight:500;overflow-wrap:anywhere}
          .dpe-preset-list-scope{font-size:12px;line-height:1.5;color:var(--dsw-alias-label-secondary)}
          .dpe-preset-list-selected{flex:none;font-size:12px;color:var(--dsw-alias-label-secondary)}
          .dpe-preset-list-actions{display:flex;align-items:center;gap:8px}
          .dpe-page-save{display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap;margin-top:16px}
          .dpe-page-footer{flex-shrink:0;border-top:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-background-primary);padding:14px 32px}
          .dpe-page-footer-inner{max-width:880px;margin:auto;display:flex;align-items:center;justify-content:space-between;gap:16px}
          .dpe-page-footer .dpe-page-save{margin:0}
          .dpe-controls-group{padding:16px 0;border-top:1px solid var(--dsw-alias-border-l2)}
          .dpe-controls-options{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));column-gap:28px;row-gap:12px;margin-top:12px}
          .dpe-control-option{display:flex;flex-direction:column;gap:4px;min-width:0}
          .dpe-control-help{display:block;margin-left:24px;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-secondary)}
          .dpe-controls-fields{display:grid;grid-template-columns:minmax(0,2fr) minmax(0,1fr);gap:20px;margin-top:16px}
          .dpe-control-field{display:flex;flex-direction:column;gap:8px;font-size:13px;min-width:0}
          .dpe-control-field textarea{min-height:64px!important}
          .dpe-controls-extra{margin-top:16px}
          .dpe-controls-body{padding:18px 0;border-top:1px solid var(--dsw-alias-border-l2)}
          @media(max-width:720px){.dpe-page-inner{padding:20px 18px;gap:16px}.dpe-page-grid{grid-template-columns:1fr;gap:16px}.dpe-page-footer{padding:12px 18px}.dpe-preset-identity{align-items:flex-start;flex-direction:column;gap:8px}.dpe-preset-identity .dpe-preset-name{max-width:none;width:100%;grid-template-columns:auto minmax(0,1fr)}.dpe-preset-summary-row{grid-template-columns:1fr;gap:10px}.dpe-preset-summary-actions{justify-content:flex-start}.dpe-preset-list-row{grid-template-columns:1fr}.dpe-preset-list-actions{justify-content:flex-end}.dpe-controls-options{column-gap:18px}.dpe-controls-fields{grid-template-columns:1fr}.dpe-page-footer-inner{flex-wrap:wrap;gap:8px}.dpe-page-footer .dpe-page-save{margin-left:auto}}
          @media(max-width:440px){.dpe-controls-options{grid-template-columns:1fr;gap:12px}.dpe-page-footer .dpe-page-save{gap:6px}}
          @media(max-width:760px){.dpe-preset-editor-modal{width:calc(100vw - 32px);max-width:calc(100vw - 32px)}}
        `;
        document.head.appendChild(style);
      }
      function ManagementPage(props) {
        var m = props.model;
        var regionState = React.useState(lastRegion), region = regionState[0];
        var paneState = React.useState(lastPane), pane = paneState[0];
        function setRegion(next) { lastRegion = next; regionState[1](next); }
        function setPane(next) { lastPane = next; paneState[1](next); }
        var pendingState = React.useState(null), pending = pendingState[0], setPending = pendingState[1];
        var modalBusyState = React.useState(false), modalBusy = modalBusyState[0], setModalBusy = modalBusyState[1];
        var newPresetState = React.useState(false), newPresetOpen = newPresetState[0], setNewPresetOpen = newPresetState[1];
        var initialGlobal = m.presetsData && m.presetsData.global || {};
        var listSelectionState = React.useState(initialGlobal.enabled ? initialGlobal.presetId || null : null);
        var listSelectedId = listSelectionState[0], setListSelectedId = listSelectionState[1];
        var listSelectionTouched = React.useRef(false);
        var applyState = React.useState(null), apply = applyState[0], setApply = applyState[1];
        var applyLock = React.useRef(false), applyRequest = React.useRef(0);
        var reviewState = React.useState(null), reviewTarget = reviewState[0], setReviewTarget = reviewState[1];
        var reviewOpenState = React.useState(false), reviewOpen = reviewOpenState[0], setReviewOpen = reviewOpenState[1];
        var deleteState = React.useState(null), deleteTarget = deleteState[0], setDeleteTarget = deleteState[1];
        var deleteBusyState = React.useState(false), deleteBusy = deleteBusyState[0], setDeleteBusy = deleteBusyState[1];
        var deleteLock = React.useRef(false);
        function closeDelete() { if (!deleteLock.current) setDeleteTarget(null); }
        function deletePreset() {
          if (!deleteTarget || deleteLock.current) return Promise.resolve(null);
          deleteLock.current = true;
          setDeleteBusy(true);
          return Promise.resolve().then(function () { return m.doPreset({ action: "delete", id: deleteTarget.id }); })
            .then(function (result) {
              if (result && result.ok !== false) setDeleteTarget(null);
              else setDeleteTarget(Object.assign({}, deleteTarget, { error: "删除未完成，请重试。" }));
              return result;
            }).catch(function (error) { setDeleteTarget(Object.assign({}, deleteTarget, { error: "删除失败：" + error.message })); })
            .finally(function () { deleteLock.current = false; setDeleteBusy(false); });
        }
        var dirty = isDirty(m);
        var dirtyRef = React.useRef(false);
        dirtyRef.current = dirty || !!m.edit || Object.keys(m.sectionDrafts || {}).length > 0;
        React.useEffect(function () {
          function warn(event) { if (dirtyRef.current) { event.preventDefault(); event.returnValue = ""; } }
          if (typeof window.addEventListener !== "function") return;
          if (unloadHandler) window.removeEventListener("beforeunload", unloadHandler);
          unloadHandler = warn;
          // Keep guarding retained drafts while the host displays another panel.
          window.addEventListener("beforeunload", unloadHandler);
        }, []);
        React.useEffect(function () { if (m.importResult && m.importResult.id) setRegion("overview"); }, [m.importResult && m.importResult.id]);
        React.useEffect(function () {
          var globalSelection = m.presetsData && m.presetsData.global;
          if (!listSelectionTouched.current) setListSelectedId(globalSelection && globalSelection.enabled ? globalSelection.presetId || null : null);
        }, [m.presetsData]);
        React.useEffect(function () { return function () { ++applyRequest.current; }; }, []);
        function select(id) {
          listSelectionTouched.current = true;
          if (dirty) setPending({ id: id });
          else { setListSelectedId(id); m.selectPreset(id); }
        }
        function reset() { if (dirty) setPending({ id: m.editingPresetId, reset: true }); else m.selectPreset(m.editingPresetId); }
        function savedPreset() { return ((m.presetsData && m.presetsData.presets) || []).find(function (p) { return p.id === m.editingPresetId; }); }
        function newPreset() {
          if (!(m.renameDraft || "").trim()) { m.setRenaming(true); if (m.flash) m.flash("请输入预设名称"); return Promise.resolve(null); }
          setModalBusy(true);
          return saveCurrent().then(function (result) {
            if (result) { setNewPresetOpen(false); m.setRenaming(false); }
            return result;
          }).finally(function () { setModalBusy(false); });
        }
        function openNewPreset() {
          listSelectionTouched.current = true;
          m.selectPreset(null);
          m.setPresetName("__new_preset__");
          m.setRenameDraft("");
          m.setRenaming(true);
          setNewPresetOpen(true);
        }
        function openEditor() {
          var one = savedPreset();
          if (!one || m.presetName === "__new_preset__") return openNewPreset();
          m.setRenameDraft(one.name || "");
          m.setRenaming(true);
          setNewPresetOpen(true);
        }
        function editPreset(preset) {
          var selectedBeforeEdit = selectedId;
          var run = function () {
            listSelectionTouched.current = true;
            m.selectPreset(preset.id);
            setListSelectedId(selectedBeforeEdit);
            m.setRenameDraft(preset.name || "");
            m.setRenaming(true);
            setNewPresetOpen(true);
          };
          if (dirty) setPending({ run: run }); else run();
        }
        function editBasePreset() {
          var run = function () {
            m.selectPreset(null);
            m.setPresetName("__new_preset__");
            m.setRenameDraft(basePreset.name);
            m.setRenaming(true);
            m.setControlsDraft(JSON.parse(JSON.stringify(basePreset.controls)));
            setNewPresetOpen(true);
          };
          if (!beforeTransfer(run)) run();
        }
        function cancelEditor() {
          if (modalBusy) return;
          setNewPresetOpen(false);
          if (m.presetName === "__new_preset__") {
            m.selectPreset(null);
            m.setPresetName("");
            m.setRenameDraft("");
          } else {
            m.selectPreset(m.editingPresetId);
          }
          m.setRenaming(false);
        }
        function copyPreset() { listSelectionTouched.current = true; m.setPresetName("__new_preset__"); m.setRenameDraft(((savedPreset() || {}).name || "预设") + "（副本）"); m.setRenaming(true); }
        function saveCurrent() {
          var one = savedPreset(), isNew = m.presetName === "__new_preset__" || !one;
          var name = isNew || m.renaming ? (m.renameDraft || "").trim() : one.name;
          if (!name) { m.setRenaming(true); if (m.flash) m.flash("请输入预设名称"); return Promise.resolve(null); }
          return Promise.resolve(m.doPreset(Object.assign({ action: isNew ? "save" : "update", name: name,
            prompts: m.presetDraft || [], selection: m.presetSelection }, !isNew ? { id: one.id } : {})));
        }
        function saveBeforeSwitch() {
          setModalBusy(true);
          saveCurrent().then(function (result) { if (result) { if (pending.run) pending.run(); else { listSelectionTouched.current = true; setListSelectedId(pending.id); m.selectPreset(pending.id); } setPending(null); } })
            .finally(function () { setModalBusy(false); });
        }
        function beforeTransfer(run) { if (dirty) { setPending({ run: run }); return true; } return false; }
        function openApply() {
          var seq = ++applyRequest.current;
          setApply({ scope: "", session: "", sessions: [], loading: true });
          m.loadApplySessions().then(function (data) { if (seq === applyRequest.current) setApply(function (previous) { return previous && Object.assign({}, previous, { sessions: data.sessions || [], loading: false }); }); })
            .catch(function (error) { if (seq === applyRequest.current) setApply(function (previous) { return previous && Object.assign({}, previous, { loading: false, loadError: "会话列表读取失败：" + error.message }); }); });
        }
        function openApplyFor(id, base) {
          var seq = ++applyRequest.current;
          setApply({ savedId: id, base: !!base, scope: "", session: "", sessions: [], loading: true });
          m.loadApplySessions().then(function (data) { if (seq === applyRequest.current) setApply(function (previous) { return previous && Object.assign({}, previous, { sessions: data.sessions || [], loading: false }); }); })
            .catch(function (error) { if (seq === applyRequest.current) setApply(function (previous) { return previous && Object.assign({}, previous, { loading: false, loadError: "会话列表读取失败：" + error.message }); }); });
        }
        function closeApply() { if (!applyLock.current) { ++applyRequest.current; setApply(null); } }
        function saveAndApply() {
          if (applyLock.current || !apply || !apply.scope || (apply.scope === "session" && !apply.session)) return;
          applyLock.current = true;
          setApply(Object.assign({}, apply, { busy: true, error: null }));
          var savedId = apply.savedId;
          (savedId ? Promise.resolve({ id: savedId }) : apply.base
            ? m.doPreset({ action: "save", name: basePreset.name, prompts: [], selection: basePreset.selection, controls: basePreset.controls })
            : saveCurrent()).then(function (result) {
            if (!result || !result.id) { setApply(Object.assign({}, apply, { busy: false, error: "保存未完成，尚未应用。请检查预设名称、正文预览或保存错误。" })); return null; }
            savedId = result.id;
            return m.applySavedPreset(savedId, apply.scope, apply.session).then(function (assigned) {
              if (assigned) {
                listSelectionTouched.current = true;
                setListSelectedId(savedId);
                setApply(null);
                if (apply.scope === "session") {
                  setReviewTarget({ sessionId: apply.session, request: applyRequest.current });
                  setReviewOpen(true);
                }
              }
              else setApply(Object.assign({}, apply, { busy: false, savedId: savedId, error: "预设已保存，应用结果尚未确认。请刷新使用状态后重试。" }));
            });
          }).catch(function (error) { setApply(Object.assign({}, apply, { busy: false, savedId: savedId,
            error: (savedId ? "预设已保存，但应用失败：" : "保存失败，尚未应用：") + error.message })); })
            .finally(function () { applyLock.current = false; });
        }
        var comboProps = Object.assign({}, props.comboProps, {
          editingPresetId: m.editingPresetId, onSelectPreset: select, onCancelDraft: reset,
          onNewPreset: function () { if (dirty) setPending({ run: openNewPreset }); else openNewPreset(); },
          onCopyPreset: copyPreset, onBeforeTransfer: beforeTransfer,
          commitImport: function (preview, acknowledged) {
            var run = function () { return m.commitImport(preview, acknowledged); };
            if (beforeTransfer(run)) return Promise.resolve(null);
            return run();
          },
        });
        var global = m.presetsData && m.presetsData.global || {};
        var globalPreset = ((m.presetsData && m.presetsData.presets) || []).find(function (p) { return p.id === global.presetId; });
        var current = savedPreset();
        var isNew = m.presetName === "__new_preset__";
        var nameValue = (m.renaming || isNew ? m.renameDraft : current ? current.name : "") || "";
        var saveDisabled = m.presetsBusy || m.transferBusy || !m.presetsData || !nameValue.trim() || !!(m.controlsDraft && (m.controlsDraft.pending || m.controlsDraft.error));
        var assignments = m.presetsData && m.presetsData.assignments || {};
        var explicitSessions = current ? Object.keys(assignments).filter(function (id) { return assignments[id] === current.id; }) : [];
        var usedGlobally = !!(current && global.enabled && global.presetId === current.id);
        var usage = isNew ? "未应用" : (usedGlobally ? "用于全局" : "") + (explicitSessions.length ? (usedGlobally ? " · " : "") + "用于 " + explicitSessions.length + " 个指定会话" : "") || "未应用";
        function button(label, onClick, extra) { return h(Button, Object.assign({ onClick: onClick, variant: "outline" }, extra), label); }
        function block(title, children) { return h("section", { className: "dpe-page-block" }, [h("h3", { key: "title" }, title), children]); }
        function regionNode(id, children) { return h("section", { key: id, id: "dpe-region-" + id, className: "dpe-page-region", hidden: region !== id, role: "tabpanel", "aria-label": regions.find(function (r) { return r[0] === id; })[1] }, children); }
        function disclosure(title, children, key) { return h("details", { key: key, className: "dpe-page-block dpe-page-disclosure", open: key === "review" ? reviewOpen : undefined, onToggle: key === "review" ? function (event) { setReviewOpen(event.currentTarget.open); } : undefined }, [h("summary", { key: "title" }, title), h("div", { key: "body" }, children)]); }
        var overview = h("div", { className: "dpe-page-stack" }, [
          props.ControlsBlock ? h("details", { key: "settings", className: "dpe-page-block dpe-page-disclosure", open: true }, [
            h("summary", { key: "summary" }, "编辑预设内容"),
            h("div", { key: "body" }, h(props.ControlsBlock, { model: m })),
          ]) : null,
          disclosure("选择提示词", h(props.ComboBlock, Object.assign({}, comboProps, { layout: "selection", collapsedNative: true })), "selection"),
          disclosure("使用范围与装配核对", [
            block("全局默认", [h("div", { key: "status", style: { marginBottom: 16 } }, global.enabled && globalPreset ? globalPreset.name : "系统提示词（原生）"),
              button("全局恢复原生", function () { m.toggleEnabled(false, null); }, { disabled: m.presetsBusy })]),
            props.ReviewBlock ? h(props.ReviewBlock, { key: "review", target: reviewTarget, editedPreset: current, dirty: dirty,
              revision: m.presetsData, sections: m.sections, library: m.list, globalEnabled: m.enabledDraft }) : null,
          ], "review"),
        ]);
        var presetList = (m.presetsData && m.presetsData.presets) || [];
        var basePreset = m.presetsData && m.presetsData.basePreset;
        var showBasePreset = basePreset && !presetList.some(function (preset) { return preset.name === basePreset.name; });
        var selectedId = listSelectedId && presetList.some(function (preset) { return preset.id === listSelectedId; }) ? listSelectedId : null;
        var listRows = [h("div", { key: "native", className: "dpe-preset-list-row", "aria-current": !selectedId && !isNew ? "true" : undefined }, [
          h("button", { key: "select", type: "button", className: "dpe-preset-list-select", "aria-pressed": !selectedId && !isNew,
            onClick: function () { select(null); } }, [
            h("span", { key: "copy", className: "dpe-preset-list-copy" }, [
              h("span", { key: "name", className: "dpe-preset-list-name" }, "DSH默认提示词"),
              h("span", { key: "scope", className: "dpe-preset-list-scope" }, "DSH默认提示词"),
            ]),
            !selectedId && !isNew ? h("span", { key: "selected", className: "dpe-preset-list-selected" }, "当前选择") : null,
          ]),
          h("div", { key: "actions", className: "dpe-preset-list-actions" }),
        ])].concat(showBasePreset ? [h("div", { key: "base", className: "dpe-preset-list-row", "data-builtin-preset": "base" }, [
          h("span", { key: "copy", className: "dpe-preset-list-copy" }, [
            h("span", { key: "name", className: "dpe-preset-list-name" }, basePreset.name),
            h("span", { key: "scope", className: "dpe-preset-list-scope" }, "插件预置"),
          ]),
          h("div", { key: "actions", className: "dpe-preset-list-actions" }, [
            button("编辑", editBasePreset, { key: "edit", disabled: m.presetsBusy || m.transferBusy }),
            button("应用", function () { var run = function () { openApplyFor(null, true); }; if (!beforeTransfer(run)) run(); }, { key: "apply", disabled: m.presetsBusy || m.transferBusy }),
          ]),
        ])] : []).concat(presetList.map(function (preset) {
          var appliedSessions = Object.keys(assignments).filter(function (id) { return assignments[id] === preset.id; }).length;
          var appliedGlobally = !!(global.enabled && global.presetId === preset.id);
          var applied = (appliedGlobally ? "用于全局" : "") + (appliedSessions ? (appliedGlobally ? " · " : "") + "用于 " + appliedSessions + " 个指定会话" : "") || "未应用";
          var selected = selectedId === preset.id;
          var editing = current && current.id === preset.id;
          return h("div", { key: preset.id, className: "dpe-preset-list-row", "aria-current": selected ? "true" : undefined }, [
            h("button", { key: "select", type: "button", className: "dpe-preset-list-select", "aria-pressed": selected,
              onClick: function () { select(preset.id); } }, [
              h("span", { key: "copy", className: "dpe-preset-list-copy" }, [
                h("span", { key: "name", className: "dpe-preset-list-name" }, preset.name || "未命名预设"),
                h("span", { key: "scope", className: "dpe-preset-list-scope" }, applied),
              ]),
              selected ? h("span", { key: "selected", className: "dpe-preset-list-selected" }, "当前选择") : null,
            ]),
            h("div", { key: "actions", className: "dpe-preset-list-actions" }, [
              button("编辑", function () { editPreset(preset); }, { key: "edit", disabled: m.presetsBusy || m.transferBusy }),
              editing && dirty
                ? button("保存并应用", openApply, { key: "apply", disabled: saveDisabled })
                : selected
                  ? button("应用", function () { openApplyFor(preset.id); }, { key: "apply", disabled: m.presetsBusy || m.transferBusy })
                : button("应用", function () {
                    var run = function () { openApplyFor(preset.id); };
                    if (!beforeTransfer(run)) run();
                  }, { key: "apply", disabled: m.presetsBusy || m.transferBusy }),
              button("删除", function () { setDeleteTarget({ id: preset.id, name: preset.name || "未命名预设" }); },
                { key: "delete", disabled: m.presetsBusy || m.transferBusy || deleteBusy }),
            ]),
          ]);
        }));
        var summary = h("div", { className: "dpe-page-stack dpe-preset-summary" }, [
          h("section", { key: "list", className: "dpe-preset-list", "aria-label": "预设列表" }, [
            h("div", { key: "heading", className: "dpe-preset-list-heading" }, [h("h2", { key: "title" }, "预设"),
              h(props.ComboBlock, Object.assign({}, comboProps, { key: "actions", layout: "manager-actions", hidePresetSelector: true }))]),
            listRows,
            isNew ? h("div", { key: "new-draft", className: "dpe-preset-list-row", "aria-current": "true" }, [
              h("span", { key: "name", className: "dpe-preset-list-name" }, "新预设（尚未保存）"),
              h("span", { key: "action", className: "dpe-preset-list-selected" }, "请在编辑浮窗中完成设置"),
            ]) : null,
          ]),
          props.ReviewBlock && reviewTarget ? h("details", { key: "review", className: "dpe-page-block dpe-page-disclosure", open: true }, [
            h("summary", { key: "title" }, "使用范围与装配核对"),
            h("div", { key: "body" }, h(props.ReviewBlock, { target: reviewTarget, editedPreset: current, dirty: dirty,
              revision: m.presetsData, sections: m.sections, library: m.list, globalEnabled: m.enabledDraft })),
          ]) : null,
        ]);
        var promptPanes = [["library", "个人提示词", props.library], ["system", "系统改写", props.sections]];
        var prompts = h("div", null, [h("div", { key: "nav", style: Object.assign({}, ROW, { marginBottom: 16 }), role: "tablist", "aria-label": "提示词内容" }, promptPanes.map(function (p) {
          return button(p[1], function () { setPane(p[0]); }, { key: p[0], role: "tab", "aria-selected": pane === p[0], variant: pane === p[0] ? "outline" : "ghost" });
        }))].concat(promptPanes.map(function (p) { return h("div", { key: p[0], hidden: pane !== p[0], className: "dpe-page-pane", role: "tabpanel", "aria-label": p[1] }, p[2]); })));
        return h("div", { className: "dpe-page" }, [h("div", { key: "content", className: "dpe-page-inner" }, [
          h("header", { key: "header", className: "dpe-page-heading" }, [h("h1", { key: "title", className: "dpe-page-title" }, "提示词管理"),
          ]),
          h("nav", { key: "nav", className: "dpe-page-nav", role: "tablist", "aria-label": "管理区域" }, regions.map(function (r) { return button(r[1], function () { setRegion(r[0]); }, { key: r[0], role: "tab", "aria-selected": region === r[0], "aria-controls": "dpe-region-" + r[0], variant: "ghost" }); })),
          m.err && region !== "runtime" ? h("div", { key: "error", role: "alert", className: "dpe-page-error" }, [m.err, button("重新读取（保留草稿）", function () { m.loadPresets(); m.load(); m.loadSections(); })]) : null,
          m.message && region !== "runtime" ? h("div", { key: "notice", role: "status", style: HINT }, m.message) : null,
          regionNode("overview", summary), regionNode("prompts", prompts),
          regionNode("runtime", props.CapabilitiesBlock ? h(props.CapabilitiesBlock, {
            onPreviewTemplate: function (id) {
              var run = function () { setRegion("overview"); return m.previewTemplate(id); };
              if (!beforeTransfer(run)) return run();
            },
          }) : props.capabilities),
          apply ? h(Modal, { key: "apply", open: true, title: apply.savedId || apply.base ? "应用预设" : "保存并应用", closeLabel: "关闭", onClose: closeApply }, [
            h("p", { key: "hint", style: HINT }, apply.savedId || apply.base ? "选择使用范围。" : "选择使用范围。保存完成后应用到所选范围。"),
            h("div", { key: "scope", style: ROW }, [
              button("全局", function () { setApply(Object.assign({}, apply, { scope: "global", error: null })); }, { key: "global", disabled: apply.busy, "aria-pressed": apply.scope === "global", variant: apply.scope === "global" ? "outline" : "ghost" }),
              button("指定会话", function () { setApply(Object.assign({}, apply, { scope: "session", error: null })); }, { key: "session", disabled: apply.busy, "aria-pressed": apply.scope === "session", variant: apply.scope === "session" ? "outline" : "ghost" }),
            ]),
            apply.scope === "global" ? h("p", { key: "global-help", style: HINT }, "用于跟随全局的会话；已单独指定预设的会话保持自己的选择。") : null,
            apply.scope ? h("p", { key: "update-help", style: HINT }, "新会话从首次请求使用；已有会话从下一次请求更新，旧历史保留。") : null,
            apply.scope === "session" ? h("label", { key: "session-picker", className: "dpe-preset-name" }, ["会话", h("select", { key: "select", value: apply.session, "aria-label": "应用到会话", disabled: apply.busy || apply.loading, style: { padding: 8, color: "var(--dsw-alias-label-primary)", background: "var(--dsw-alias-interactive-bg-hover)", border: "1px solid var(--dsw-alias-border-l2)", borderRadius: 6, maxWidth: "100%" },
              onChange: function (event) { setApply(Object.assign({}, apply, { session: event.target.value })); } }, [h("option", { key: "empty", value: "" }, apply.loading ? "正在读取会话…" : "选择已打开的会话")].concat(apply.sessions.map(function (s) { return h("option", { key: s.id, value: s.id }, (s.name || "未命名会话") + " · " + s.id.replace(/^session-/, "").slice(0, 8)); }))),
              !apply.loading && !apply.sessions.length ? h("span", { key: "empty", style: HINT }, "暂无可选会话，请先打开一个会话。") : null]) : null,
            apply.loadError ? h("p", { key: "load-error", role: "alert", className: "dpe-page-error" }, apply.loadError) : null,
            apply.error ? h("p", { key: "error", role: "alert", className: "dpe-page-error" }, apply.error) : null,
            h("div", { key: "actions", className: "dpe-page-save" }, [
              button(apply.busy ? "处理中…" : apply.savedId || apply.base ? (apply.error ? "重试应用" : "应用") : "保存并应用", saveAndApply, { key: "confirm", variant: "primary", disabled: apply.busy || !apply.scope || (apply.scope === "session" && !apply.session) }),
              button("取消", closeApply, { key: "cancel", disabled: apply.busy }),
            ]),
          ]) : null,
          deleteTarget ? h(Modal, { key: "delete-preset", open: true, title: "删除预设", closeLabel: "关闭", onClose: closeDelete }, [
            h("p", { key: "name" }, "删除预设「" + deleteTarget.name + "」？"),
            h("p", { key: "keep", style: HINT }, "只删除预设组合，个人提示词和系统改写正文均保留。"),
            global.presetId === deleteTarget.id ? h("p", { key: "global", style: HINT }, global.enabled ? "全局及跟随全局的会话将恢复原生提示词。" : "将清除全局选择（全局注入当前关闭）。") : null,
            Object.keys(assignments).some(function (id) { return assignments[id] === deleteTarget.id; })
              ? h("p", { key: "sessions", style: HINT }, Object.keys(assignments).filter(function (id) { return assignments[id] === deleteTarget.id; }).length + " 个单独指定该预设的会话将恢复跟随全局。") : null,
            dirty && m.editingPresetId === deleteTarget.id ? h("p", { key: "draft", style: HINT }, "该预设未保存的修改也会放弃。") : null,
            deleteTarget.error ? h("p", { key: "error", role: "alert", className: "dpe-page-error" }, deleteTarget.error) : null,
            h("div", { key: "actions", className: "dpe-page-save" }, [
              button(deleteBusy ? "删除中…" : "删除", deletePreset, { key: "delete", variant: "primary", disabled: deleteBusy || m.presetsBusy }),
              button("取消", closeDelete, { key: "cancel", disabled: deleteBusy || m.presetsBusy }),
            ]),
          ]) : null,
          pending ? h(Modal, { key: "unsaved", open: true, title: "处理未保存的预设修改", closeLabel: "关闭", onClose: function () { if (!modalBusy) setPending(null); } }, [
            h("p", { key: "text", style: HINT }, "切换或重新读取编辑对象前，选择保存或放弃这份预设草稿。独立的正文编辑会保留。"),
            !current || m.presetName === "__new_preset__" ? h(Input, { key: "name", value: m.renameDraft, "aria-label": "待保存预设名称", placeholder: "预设名称", onChange: function (e) { m.setRenameDraft(e.target.value); } }) : null,
            m.err ? h("p", { key: "error", role: "alert", className: "dpe-page-error" }, m.err) : null,
            h("div", { key: "actions", style: Object.assign({}, ROW, { justifyContent: "flex-end", marginTop: 20 }) }, [
              button("保存后继续", saveBeforeSwitch, { disabled: modalBusy || ((!current || m.presetName === "__new_preset__") && !m.renameDraft.trim()), variant: "primary" }),
              button("放弃修改", function () { if (pending.run) { m.selectPreset(m.editingPresetId); pending.run(); } else { listSelectionTouched.current = true; setListSelectedId(pending.id); m.selectPreset(pending.id); } setPending(null); }, { disabled: modalBusy }),
              button("继续编辑", function () { setPending(null); }, { disabled: modalBusy }),
            ]),
          ]) : null,
          newPresetOpen ? h(Modal, { key: "new-preset", open: true, title: m.presetName === "__new_preset__" ? "新建预设" : "编辑预设", closeLabel: "关闭", className: "dpe-preset-editor-modal", onClose: cancelEditor }, [
            h("div", { key: "editor", className: "dpe-new-preset-editor" }, [
              h("label", { key: "name", className: "dpe-modal-field" }, [
                "预设名称",
                h(Input, { key: "input", value: m.renameDraft || "", autoFocus: true, "aria-label": "预设名称", placeholder: "输入预设名称", disabled: modalBusy,
                  onChange: function (event) { m.setRenameDraft(event.target.value); },
                  onKeyDown: function (event) { if (event.key === "Enter" && (m.renameDraft || "").trim()) newPreset(); }, }),
              ]),
              h("div", { key: "body", className: "dpe-new-preset-body" }, overview),
            ]),
            h("div", { key: "actions", className: "dpe-page-save" }, [
              button("保存", newPreset, { key: "save", variant: "primary", disabled: modalBusy || !(m.renameDraft || "").trim() || saveDisabled }),
              button("取消", cancelEditor, { key: "cancel", disabled: modalBusy }),
            ]),
          ]) : null,
        ])]);
      }
      return { ManagementPage: ManagementPage, installStyles: installStyles, isDirty: isDirty };
    }
    return { create: create };
  },
});
