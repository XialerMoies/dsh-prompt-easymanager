// DSH chunk registration is required even when this module only exports model helpers.
window.__ModuleLoader__.load({
  id: "dsh-prompt-easymanager",
  chunk: "client.editor.model.js",
  factory: (require) => {
    var react = require("react");
    function create(api, actionsBox) {
      var presetById = actionsBox.presetById;
      // In-memory only: survive host panel unmounts, never persist unsaved text to disk.
      var retained = null;
      var draftKeys = ["list", "err", "edit", "openId", "sections", "openSection", "sectionDrafts", "presetsData", "presetName", "presetDraft", "presetSelection", "enabledDraft", "closedCats", "renaming", "renameDraft", "importPreview", "transferError", "importResult", "editingPresetId", "presetEditRevision", "controlsDraft"];
      function useDraftState(key, initial) {
        return react.useState(retained ? retained.values[key] : initial);
      }
      function useEditorModel() {
        var listSt = useDraftState("list", null);
        var list = listSt[0];
        var setList = listSt[1];
        var busySt = react.useState(false);
        var busy = busySt[0];
        var setBusy = busySt[1];
        var errSt = useDraftState("err", null);
        var err = errSt[0];
        var setErr = errSt[1];
        var editSt = useDraftState("edit", null);
        var edit = editSt[0];
        var setEdit = editSt[1];
        var msgSt = react.useState(null);
        var message = msgSt[0];
        var setMessage = msgSt[1];
        var openSt = useDraftState("openId", null);
        var openId = openSt[0];
        var setOpenId = openSt[1];
        var secSt = useDraftState("sections", null);
        var sections = secSt[0];
        var setSections = secSt[1];
        var secBusySt = react.useState(false);
        var sectionsBusy = secBusySt[0];
        var setSectionsBusy = secBusySt[1];
        var secOpenSt = useDraftState("openSection", null);
        var openSection = secOpenSt[0];
        var setOpenSection = secOpenSt[1];
        var secDraftSt = useDraftState("sectionDrafts", {});
        var sectionDrafts = secDraftSt[0];
        var setSectionDrafts = secDraftSt[1];
        var preSt = useDraftState("presetsData", null);
        var presetsData = preSt[0];
        var setPresetsData = preSt[1];
        var preBusySt = react.useState(false);
        var presetsBusy = preBusySt[0];
        var setPresetsBusy = preBusySt[1];
        var preNameSt = useDraftState("presetName", "");
        var presetName = preNameSt[0];
        var setPresetName = preNameSt[1];
        var draftSt = useDraftState("presetDraft", null);
        var presetDraft = draftSt[0];
        var setPresetDraft = draftSt[1];
        var preSecSt = useDraftState("presetSelection", null);
        var presetSelection = preSecSt[0];
        var setPresetSelection = preSecSt[1];
        var presetSections = presetSelection && presetSelection.sections ? presetSelection.sections : {};
        var setPresetSections = function (next) {
          setPresetSelection(function (prev) {
            return Object.assign({}, prev || {}, { sections: next || {} });
          });
        };
        var enSt = useDraftState("enabledDraft", null);
        var enabledDraft = enSt[0];
        var setEnabledDraft = enSt[1];
        var catSt = useDraftState("closedCats", []);
        var closedCats = catSt[0];
        var setClosedCats = catSt[1];
        var rnSt = useDraftState("renaming", false);
        var renaming = rnSt[0];
        var setRenaming = rnSt[1];
        var rnDraftSt = useDraftState("renameDraft", "");
        var renameDraft = rnDraftSt[0];
        var setRenameDraft = rnDraftSt[1];
        var timerRef = react.useRef(null);
        var mountedRef = react.useRef(true);
        var sectionsRequestRef = react.useRef(0);
        var sectionsStateRef = react.useRef(retained ? retained.values.sections : null);
        var sectionMessageTimerRef = react.useRef(null);
        var sectionMessageSt = react.useState(null);
        var sectionMessage = sectionMessageSt[0];
        var setSectionMessage = sectionMessageSt[1];
        var importSt = useDraftState("importPreview", null);
        var importPreview = importSt[0];
        var setImportPreview = importSt[1];
        var transferBusySt = react.useState(false);
        var transferBusy = transferBusySt[0];
        var setTransferBusy = transferBusySt[1];
        var transferErrorSt = useDraftState("transferError", null);
        var transferError = transferErrorSt[0];
        var setTransferError = transferErrorSt[1];
        var importResultSt = useDraftState("importResult", null);
        var importResult = importResultSt[0];
        var setImportResult = importResultSt[1];
        var transferBusyRef = react.useRef(false);
        var transferRequestRef = react.useRef(0);
        var editingState = useDraftState("editingPresetId", undefined);
        var editingPresetId = editingState[0], setEditingPresetId = editingState[1];
        var revisionState = useDraftState("presetEditRevision", null);
        var presetEditRevision = revisionState[0], setPresetEditRevision = revisionState[1];
        var sectionBaselinesRef = react.useRef(retained ? retained.sectionBaselines : {});
        var presetBaselineRef = react.useRef(retained ? retained.presetBaseline : null);
        var controlsState = useDraftState("controlsDraft", null);
        var controlsDraft = controlsState[0], setControlsDraft = controlsState[1];
        function setSectionDraft(next) {
          setSectionDrafts(function (previous) {
            var value = typeof next === "function" ? next(previous) : next;
            Object.keys(value).forEach(function (name) {
              if (!Object.prototype.hasOwnProperty.call(previous, name)) sectionBaselinesRef.current[name] = (sectionsStateRef.current && sectionsStateRef.current.rewriteRevisions || {})[name] || null;
            });
            Object.keys(previous).forEach(function (name) { if (!(name in value)) delete sectionBaselinesRef.current[name]; });
            return value;
          });
        }
        var flash = react.useCallback(function (t) {
          setMessage(t);
          if (timerRef.current) clearTimeout(timerRef.current);
          timerRef.current = setTimeout(function () {
            if (mountedRef.current) setMessage(null);
          }, 4000);
        }, []);
        var showSectionMessage = function (text) {
          if (sectionMessageTimerRef.current) clearTimeout(sectionMessageTimerRef.current);
          setSectionMessage(text || null);
          if (text && !/^失败/.test(text)) {
            sectionMessageTimerRef.current = setTimeout(function () {
              if (mountedRef.current) setSectionMessage(null);
            }, 4000);
          }
        };
        var state = {
          controlsDraft,
          setControlsDraft,
          list,
          setList,
          busy,
          setBusy,
          err,
          setErr,
          edit,
          setEdit,
          message,
          setMessage,
          openId,
          setOpenId,
          sections,
          setSections,
          sectionsBusy,
          setSectionsBusy,
          openSection,
          setOpenSection,
          sectionDrafts,
          setSectionDrafts: setSectionDraft,
          sectionBaselinesRef,
          editingPresetId,
          setEditingPresetId,
          presetEditRevision,
          presetBaselineRef,
          setPresetEditRevision,
          presetsData,
          setPresetsData,
          presetsBusy,
          setPresetsBusy,
          presetName,
          setPresetName,
          presetDraft,
          setPresetDraft,
          presetSelection,
          setPresetSelection,
          presetSections,
          setPresetSections,
          enabledDraft,
          setEnabledDraft,
          closedCats,
          setClosedCats,
          renaming,
          setRenaming,
          renameDraft,
          setRenameDraft,
          timerRef,
          mountedRef,
          sectionsRequestRef,
          sectionsStateRef,
          sectionMessageTimerRef,
          sectionMessage,
          setSectionMessage,
          importPreview,
          setImportPreview,
          transferBusy,
          setTransferBusy,
          transferError,
          setTransferError,
          importResult,
          setImportResult,
          transferBusyRef,
          transferRequestRef,
          flash,
          showSectionMessage,
        };
        // Actions are stable; each invocation reads the latest render rather than a captured draft.
        var currentRef = react.useRef(null);
        currentRef.current = state;
        var actionsRef = react.useRef(null);
        if (!actionsRef.current)
          actionsRef.current = actionsBox.createActions(function () {
            return currentRef.current;
          });
        var { load, loadSections, loadPresets } = actionsRef.current;
        react.useEffect(function () {
          mountedRef.current = true;
          if (controlsDraft && controlsDraft.pending) actionsRef.current.stageControls({});
          return function () {
            mountedRef.current = false;
            var latest = currentRef.current, values = {};
            draftKeys.forEach(function (key) { values[key] = latest[key]; });
            if (latest.busy || latest.sectionsBusy || latest.presetsBusy || latest.transferBusy) {
              values.err = "离开时有操作尚未返回结果。草稿已保留，请重新读取核对；如已保存，请取消对应草稿后继续。";
            }
            retained = { values: values, presetBaseline: latest.presetBaselineRef.current, sectionBaselines: latest.sectionBaselinesRef.current };
            if (timerRef.current) clearTimeout(timerRef.current);
            if (sectionMessageTimerRef.current) clearTimeout(sectionMessageTimerRef.current);
          };
        }, []);

        react.useEffect(
          function () {
            load();
          },
          [load],
        );

        react.useEffect(
          function () {
            loadSections();
          },
          [loadSections],
        );

        react.useEffect(
          function () {
            loadPresets();
          },
          [loadPresets],
        );

        react.useEffect(
          function () {
            if (presetsData && editingPresetId === undefined) actionsRef.current.selectPreset(presetsData.global && presetsData.global.presetId);
          },
          [presetsData, editingPresetId],
        );
        return Object.assign({}, state, actionsRef.current);
      }
      return { useEditorModel: useEditorModel };
    }
    return { create: create };
  },
});
