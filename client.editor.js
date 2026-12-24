// The model owns drafts; regions only organize the existing native components.
window.__ModuleLoader__.load({
  id: "dsh-prompt-easymanager", chunk: "client.editor.js",
  factory: (require) => {
    var react = require("react");
    function create(api, modelBox) {
      function PromptEditor(props) {
        var m = modelBox.useEditorModel();
        var prompts = m.list && m.list.prompts || [];
        var comboProps = {
          presetsData: m.presetsData, presetsBusy: m.presetsBusy, prompts: prompts,
          renaming: m.renaming, renameDraft: m.renameDraft, setRenaming: m.setRenaming, setRenameDraft: m.setRenameDraft,
          presetName: m.presetName, setPresetName: m.setPresetName, loadPresets: m.loadPresets, flash: m.flash, doPreset: m.doPreset,
          presetDraft: m.presetDraft, setPresetDraft: m.setPresetDraft, saveDraft: m.saveDraft,
          presetSections: m.presetSections, setPresetSections: m.setPresetSections,
          presetSelection: m.presetSelection, setPresetSelection: m.setPresetSelection, sectionsData: m.sections,
          MasterSwitch: props.MasterSwitch, globalEnabled: m.enabledDraft, onToggleGlobal: m.toggleEnabled,
          importPreview: m.importPreview, previewImport: m.previewImport, previewTemplate: m.previewTemplate,
          commitImport: m.commitImport, setImportPreview: m.setImportPreview, ImportPanel: props.ImportPanel,
          TransferStatus: props.TransferStatus, transferBusy: m.transferBusy, transferError: m.transferError,
          importResult: m.importResult, cancelImport: m.cancelImport, clearTransferStatus: m.clearTransferStatus,
          reportImportError: m.reportImportError, reportTransferError: m.setTransferError,
        };
        var library = props.LibraryBlock && react.createElement(props.LibraryBlock, {
          prompts: prompts, presets: m.presetsData && m.presetsData.presets || [], busy: m.busy, edit: m.edit, openId: m.openId, closedCats: m.closedCats,
          builtinCategories: m.list && m.list.categories || [], customCategories: m.list && m.list.customCategories || [],
          message: m.message, err: m.err, send: m.send, setEdit: m.setEdit, setOpenId: m.setOpenId,
          setClosedCats: m.setClosedCats, load: m.load, reload: m.reloadLibrary,
        });
        var sections = props.SectionsBlock && react.createElement(props.SectionsBlock, {
          sections: m.sections, sectionsBusy: m.sectionsBusy, openSection: m.openSection, setOpenSection: m.setOpenSection,
          sectionDrafts: m.sectionDrafts, setSectionDrafts: m.setSectionDrafts, applySection: m.applySection,
          loadSections: m.loadSections, helpIcon: props && props.helpIcon, message: m.sectionMessage,
        });
        var capabilities = props.CapabilitiesBlock && react.createElement(props.CapabilitiesBlock);
        if (props.ManagementPage) return react.createElement(props.ManagementPage, {
          model: m, ComboBlock: props.ComboBlock, comboProps: comboProps, library: library,
          sections: sections, capabilities: capabilities, CapabilitiesBlock: props.CapabilitiesBlock, ReviewBlock: props.ReviewBlock, ControlsBlock: props.ControlsBlock,
        });
        return react.createElement("div", { style: api.style.SECTION }, [
          react.createElement("div", { key: "header", style: { display: "flex", flexDirection: "column", gap: "4px" } }, [
            react.createElement("h2", { key: "heading", style: { margin: "0", fontSize: "18px", fontWeight: "600" } }, "提示词管理"),
            react.createElement("p", { key: "intro", style: { margin: "0", fontSize: "13px", color: "var(--dsw-alias-label-tertiary)" } }, "整理提示词与改写，保存成预设，再应用到全局或指定会话。"),
          ]),
          m.err ? react.createElement("div", { key: "error", role: "alert", style: api.style.NOTICE_ROW }, m.err) : null,
          m.list === null ? react.createElement("div", { key: "loading", style: api.style.STATUS_LINE }, "读取中…") : null,
          react.createElement("div", { key: "combo", style: { marginTop: "12px" } }, props.ComboBlock ? react.createElement(props.ComboBlock, comboProps) : null),
          library, sections, capabilities,
          m.list && m.list.promptsDir ? react.createElement("div", { key: "directory", style: api.style.HINT }, "正文写在 " + m.list.promptsDir) : null,
        ].filter(Boolean));
      }
      return { PromptEditor: PromptEditor };
    }
    return { create: create };
  },
});
