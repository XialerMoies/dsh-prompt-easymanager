// DSH chunk registration is required even when this module only exports model helpers.
window.__ModuleLoader__.load({
  id: "dsh-prompt-easymanager",
  chunk: "client.editor.actions.js",
  factory: (require) => {
    function create(api) {
      var { ROUTE_EDIT, ROUTE_GLOBAL, ROUTE_SECTIONS, ROUTE_PRESETS, ROUTE_RELOAD, ROUTE_STATE, ROUTE_ASSIGN } = api.route;
      function request(url, method, body) {
        var options = { method: method };
        if (body !== undefined) {
          options.headers = { "content-type": "application/json" };
          options.body = JSON.stringify(body);
        }
        return fetch(url, options).then(function (res) {
          return res.json().then(function (data) {
            if (!res.ok || data.ok === false) {
              var error = new Error(data.error || (method === "GET" ? "GET HTTP " : "HTTP ") + res.status);
              error.status = res.status;
              error.outcome = data.outcome;
              error.detail = data;
              throw error;
            }
            return data;
          });
        });
      }
      function presetById(d, id) {
        if (!d || !d.presets) return null;
        if (Array.isArray(d.presets)) {
          for (var i = 0; i < d.presets.length; i++) {
            if (d.presets[i] && d.presets[i].id === id) return d.presets[i];
          }
          return null;
        }
        var one = d.presets[id];
        return one ? Object.assign({ id: id }, one) : null;
      }
      function createActions(getState) {
        var presetWriting = false, libraryWriting = false, sectionWriting = false, assigning = false;
        var listRequest = 0, presetRequest = 0, controlsRequest = 0;
        function load() {
          var requestId = ++listRequest;
          var { setList, setErr, setEnabledDraft, mountedRef } = getState();
          return request(ROUTE_EDIT, "GET")
            .then(function (d) {
              if (!mountedRef.current || requestId !== listRequest) return;
              setList(d);

              setEnabledDraft(d.enabled !== false);

              setErr(null);
            })
            .catch(function (e) {
              if (mountedRef.current && requestId === listRequest) setErr((e && e.message) || String(e));
            });
        }

        function toggleEnabled(next, presetId) {
          ++listRequest;
          var { enabledDraft, setEnabledDraft, setErr, mountedRef, flash } = getState();
          var hasPresetOverride = arguments.length > 1;
          var prev = enabledDraft;
          setEnabledDraft(next);

          var body = { enabled: next };
          if (arguments.length > 1) body.presetId = presetId;
          return request(ROUTE_GLOBAL, "POST", body)
            .then(function (d) {
              if (!mountedRef.current) return null;
              flash(d && d.note ? d.note : "已更新");
              load();
              if (hasPresetOverride) loadPresets();
              return null;
            })
            .catch(function (e) {
              if (!mountedRef.current) return null;
              setEnabledDraft(prev);
              setErr("全局使用设置保存失败：" + ((e && e.message) || String(e)));
              return null;
            });
        }

        function loadApplySessions(sessionId) {
          return request(ROUTE_STATE + "?review=1" + (sessionId ? "&session=" + encodeURIComponent(sessionId) : ""), "GET");
        }

        // Save and assignment are separate writes. Never report a failed assignment as a failed save.
        function applySavedPreset(id, scope, sessionId) {
          if (assigning) return Promise.resolve(null);
          if (!id || ["global", "session"].indexOf(scope) < 0 || (scope === "session" && !sessionId)) return Promise.reject(new Error("请选择应用范围。"));
          assigning = true;
          var state = getState();
          return request(scope === "global" ? ROUTE_GLOBAL : ROUTE_ASSIGN, "POST", scope === "global" ? { enabled: true, presetId: id } : { sessionId: sessionId, presetId: id })
            .then(function (result) {
              if (!state.mountedRef.current) return null;
              state.flash(scope === "global" ? "已保存并用于全局" : "已保存并用于所选会话");
              return Promise.all([loadPresets(), load()]).then(function () { return result; });
            }).finally(function () { assigning = false; });
        }

        // 只接收最新一次读取，避免旧响应覆盖刚保存的改写。
        function loadSections() {
          var { setSections, mountedRef, sectionsRequestRef, sectionsStateRef, showSectionMessage } =
            getState();

          var requestId = ++sectionsRequestRef.current;
          var url = ROUTE_SECTIONS;
          return request(url, "GET")
            .then(function (d) {
              if (!mountedRef.current || sectionsRequestRef.current !== requestId) {
                return null;
              }
              sectionsStateRef.current = d;
              setSections(d);

              showSectionMessage(null);
              return null;
            })
            .catch(function (e) {
              if (mountedRef.current && sectionsRequestRef.current === requestId) {
                if (sectionsStateRef.current && sectionsStateRef.current.outcome === "stored-only") return;
                showSectionMessage("失败：" + ((e && e.message) || String(e)));
              }
            });
        }

        function loadPresets(refreshControls) {
          var requestId = ++presetRequest;
          var { setErr, setPresetsData, mountedRef } = getState();

          var url = ROUTE_PRESETS;
          return request(url, "GET")
            .then(function (d) {
              if (!mountedRef.current || requestId !== presetRequest) return null;
              setPresetsData(d);
              var state = getState(), baseline = state.presetBaselineRef && state.presetBaselineRef.current;
              if (refreshControls === true && baseline && !state.controlsDraft) {
                var selected = presetById(d, state.editingPresetId);
                if (selected && selected.revision === state.presetEditRevision) baseline.controlsView = JSON.parse(JSON.stringify(selected.controlsView));
              }
              return d;
            })
            .catch(function (e) {
              if (mountedRef.current && requestId === presetRequest) setErr((e && e.message) || String(e));
            });
        }

        function selectPreset(id, data) {
          var s = getState();
          ++controlsRequest;
          if (s.setControlsDraft) s.setControlsDraft(null);
          var one = presetById(data || s.presetsData, id);
          if (s.setEditingPresetId) s.setEditingPresetId(one ? one.id : null);
          if (s.setPresetEditRevision) s.setPresetEditRevision(one ? one.revision : null);
          if (s.presetBaselineRef) s.presetBaselineRef.current = JSON.parse(JSON.stringify(one || { prompts: [], selection: {}, controlsView: (data || s.presetsData || {}).emptyControls }));
          s.setPresetDraft(one && Array.isArray(one.prompts) ? one.prompts.slice() : []);
          s.setPresetSelection(Object.assign({ listed: [], excluded: [], sections: {}, known: [] }, one && one.selection || {}));
          if (s.setPresetName) s.setPresetName("");
          s.setRenaming(false);
          s.setRenameDraft("");
        }

        function controlsValue() {
          var s = getState(), base = s.presetBaselineRef && s.presetBaselineRef.current;
          var view = base && base.controlsView || (s.presetsData || {}).emptyControls;
          return s.controlsDraft || (view ? { version: 1, generatorVersion: view.generatorVersion || 1, enabled: view.enabled !== false, partial: view.partial, mode: view.status === "custom" ? "custom" : "generated", options: view.options, text: view.text, expectedRevision: view.revision, unknown: view.status === "unknown", reason: view.reason, legacy: view.status === "none" && !!(base && base.prompts && base.prompts.length) } : null);
        }
        function stageControls(patch) {
          var s = getState(), value = controlsValue();
          if (!value || value.unknown) return Promise.resolve(null);
          var seq = ++controlsRequest, draft = Object.assign({}, value, patch, { error: null });
          draft.options = Object.assign({}, value.options, patch.options || {});
          draft.pending = draft.mode === "generated";
          s.setControlsDraft(draft);
          if (!draft.pending) return Promise.resolve(draft);
          return request(ROUTE_PRESETS, "POST", { action: "controls-preview", options: draft.options }).then(function (result) {
            if (s.mountedRef.current && seq === controlsRequest) s.setControlsDraft(Object.assign({}, draft, { text: result.text, pending: false }));
            return result;
          }).catch(function (error) {
            if (s.mountedRef.current && seq === controlsRequest) s.setControlsDraft(Object.assign({}, draft, { pending: false, error: error.message }));
            return null;
          });
        }
        function previewControls(options) { return request(ROUTE_PRESETS, "POST", { action: "controls-preview", options: options }); }
        function previewConfig(id) { return request(ROUTE_PRESETS, "POST", { action: "config-preview", id: id }); }

        function previewImport(markdown, name, choices, source) {
          var {
            sections,
            mountedRef,
            setImportPreview,
            setTransferBusy,
            setTransferError,
            setImportResult,
            transferBusyRef,
            transferRequestRef,
          } = getState();
          if (transferBusyRef.current) return Promise.resolve(null);
          transferBusyRef.current = true;
          setTransferBusy(true);
          setTransferError(null);
          setImportResult(null);
          if (name === undefined && choices === undefined) setImportPreview(null);
          var requestId = ++transferRequestRef.current;
          var selected = choices || { prompts: {}, sections: {} };
          var isTemplate = markdown && typeof markdown === "object" && typeof markdown.template === "string";
          var templateId = isTemplate ? markdown.template : null;
          var origin = isTemplate ? "template" : source;
          var makePreview = function (content) { markdown = content; return request(ROUTE_PRESETS, "POST", {
            action: "import-preview",
            markdown: markdown,
            name: name,
            choices: selected,
          }); };
          var pending = isTemplate ? request(ROUTE_PRESETS + "?template=" + encodeURIComponent(templateId), "GET").then(function (d) { return makePreview(d.markdown); }) : makePreview(markdown);
          return pending
            .then(function (d) {
              if (mountedRef.current && requestId === transferRequestRef.current)
                setImportPreview({
                  markdown: markdown,
                  source: origin,
                  data: d.preview,
                  draftName: d.preview.name,
                  choices: selected,
                  dirty: false,
                });
              return d;
            })
            .catch(function (e) {
              if (mountedRef.current) setTransferError((e && e.message) || String(e));
              return null;
            })
            .then(function (result) {
              transferBusyRef.current = false;
              if (mountedRef.current) setTransferBusy(false);
              return result;
            });
        }

        function previewTemplate(id) { return previewImport({ template: id || "delivery" }); }

        function commitImport(preview, acknowledged) {
          var {
            mountedRef,
            setImportPreview,
            setTransferBusy,
            setTransferError,
            setImportResult,
            transferBusyRef,
          } = getState();
          if (transferBusyRef.current || preview.dirty) return Promise.resolve(null);
          transferBusyRef.current = true;
          setTransferBusy(true);
          setTransferError(null);
          return request(ROUTE_PRESETS, "POST", {
            action: "import-commit",
            markdown: preview.markdown,
            name: preview.draftName,
            choices: preview.choices,
            revision: preview.data.revision,
            planToken: preview.data.planToken,
            acknowledgeSharedChanges: acknowledged === true,
          })
            .then(function (d) {
              if (mountedRef.current) {
                setImportPreview(null);
                setImportResult(preview.source === "template" ? Object.assign({}, d, { source: "template" }) : d);
                load();
                loadSections();
                return loadPresets().then(function (fresh) {
                  if (fresh && mountedRef.current) selectPreset(d.id, fresh);
                  return d;
                });
              }
              return d;
            })
            .catch(function (e) {
              if (!mountedRef.current) return null;
              var detail = e.detail || {};
              if (detail.outcome === "preview-stale" && detail.preview)
                setImportPreview({
                  markdown: preview.markdown,
                  data: detail.preview,
                  draftName: detail.preview.name,
                  choices: preview.choices,
                  dirty: false,
                });
              setTransferError(e.message + (detail.recoveryPath ? " 恢复资料：" + detail.recoveryPath : ""));
              return null;
            })
            .then(function (result) {
              transferBusyRef.current = false;
              if (mountedRef.current) setTransferBusy(false);
              return result;
            });
        }

        function reloadLibrary() {
          var { setBusy, mountedRef, flash } = getState();
          setBusy(true);
          return request(ROUTE_RELOAD, "POST")
            .then(function (d) {
              if (!mountedRef.current) return null;
              flash("已重新读取提示词库");
              load();
              loadPresets();
              loadSections();
              return d;
            })
            .catch(function (e) {
              if (mountedRef.current) flash("重新读取失败：" + ((e && e.message) || String(e)));
              return null;
            })
            .then(function (d) {
              if (mountedRef.current) setBusy(false);
              return d;
            });
        }

        function doPreset(payload) {
          if (presetWriting) return Promise.resolve(null);
          var check = payload.controls || getState().controlsDraft;
          if (["save", "update"].indexOf(payload.action) >= 0 && check && (check.pending || check.error)) {
            getState().setErr(check.pending ? "正文预览正在更新，请稍后保存。" : "正文预览失败，请重新调整选项后保存：" + check.error);
            return Promise.resolve(null);
          }
          presetWriting = true;
          ++presetRequest;
          var state = getState();
          var { setErr, sections, setPresetsBusy, mountedRef, flash } = state;
          setPresetsBusy(true);
          var url = ROUTE_PRESETS;

          var body = Object.assign({}, payload);
          if (payload.action === "save" || payload.action === "update") {
            if (!body.controls && state.controlsDraft) body.controls = state.controlsDraft;
            if (payload.action === "save" && !payload.controls && state.editingPresetId && state.presetBaselineRef && state.presetBaselineRef.current && (state.controlsDraft || state.presetBaselineRef.current.controls)) {
              var baseline = state.presetBaselineRef.current;
              body.controlsSource = state.editingPresetId;
              body.sourceRevision = state.presetEditRevision;
              body.sourceControlsRevision = baseline.controlsView && baseline.controlsView.revision;
            }
          }
          if (payload.action === "update" || payload.action === "delete") {
            var item = presetById(state.presetsData, payload.id);
            body.expectedRevision = payload.id === state.editingPresetId ? state.presetEditRevision : item && item.revision;
          }
          if ((payload.action === "save" || payload.action === "update") && !payload.availableNative) {
            var avail = sections && sections.availableNative;
            if (Array.isArray(avail) && avail.length > 0) {
              body = Object.assign({}, body, { availableNative: avail });
            }
          }
          return request(url, "POST", body)
            .then(function (d) {
              if (!mountedRef.current) return null;
              flash(d && d.warning || (
                payload.action === "save"
                  ? "已存为「" + payload.name + "」"
                  : payload.action === "update"
                    ? "已保存"
                    : payload.action === "apply"
                      ? "已切换到「" + (d && d.name) + "」"
                      : payload.action === "rename"
                        ? "已改名为「" + (d && d.name) + "」"
                        : "已删除"
              ));

              load();
              loadSections();
              setErr(null);
              return loadPresets().then(function (fresh) {
                if (fresh && (payload.action === "save" || payload.action === "update" ||
                    (payload.action === "delete" && payload.id === getState().editingPresetId))) {
                  selectPreset(payload.action === "delete" ? null : d.id, fresh);
                }
                return d || null;
              });
            })
            .catch(function (e) {
              if (mountedRef.current) setErr("失败：" + ((e && e.message) || String(e)) + (e.detail && e.detail.recoveryPath ? " 恢复资料：" + e.detail.recoveryPath : ""));
            })
            .then(function (d) {
              presetWriting = false;
              if (mountedRef.current) setPresetsBusy(false);
              return d || null;
            });
        }

        function saveDraft(nextIds, name, nextSelection) {
          var { presetsData, editingPresetId, presetName, setPresetsBusy, presetSelection, setRenaming, setRenameDraft, flash } =
            getState();

          var selection = nextSelection || presetSelection;
          var matched =
            presetName !== "__new_preset__" && typeof editingPresetId === "string"
              ? presetById(presetsData, editingPresetId)
              : null;
          if (matched) {
            setPresetsBusy(true);
            return doPreset(
              Object.assign(
                { action: "update", id: matched.id, prompts: nextIds },
                selection ? { selection: selection } : {},
              ),
            );
          }
          var nm = (name || "").trim();
          if (!nm) {
            flash("先给它起个名字");
            setRenaming(true);
            setRenameDraft("");
            return null;
          }
          setPresetsBusy(true);
          return doPreset(
            Object.assign(
              { action: "save", name: nm, prompts: nextIds },
              selection ? { selection: selection } : {},
            ),
          );
        }

        function applySection(name, action, text) {
          if (sectionWriting) return Promise.resolve(false);
          sectionWriting = true;
          var {
            setSections,
            setSectionsBusy,
            mountedRef,
            sectionsRequestRef,
            sectionsStateRef,
            showSectionMessage,
          } = getState();

          // 写入开始即作废旧 GET；保存成功后直接使用返回状态。
          ++sectionsRequestRef.current;
          setSectionsBusy(true);
          var body = { name: name, action: action };
          var current = getState();
          var baselines = current.sectionBaselinesRef && current.sectionBaselinesRef.current;
          var revisions = current.sectionsStateRef.current && current.sectionsStateRef.current.rewriteRevisions || {};
          body.expectedRevision = action === "replace" && baselines && Object.prototype.hasOwnProperty.call(baselines, name) ? baselines[name] : revisions[name] || null;
          if (action === "replace") body.text = text;
          var url = ROUTE_SECTIONS;
          return request(url, "POST", body)
            .then(function (d) {
              if (!mountedRef.current) return null;
              sectionsStateRef.current = d;
              setSections(d);
              showSectionMessage(
                (action === "replace"
                  ? "已保存改写正文；是否注入由预设中的改写 tag 决定"
                  : action === "delete"
                    ? "已删除改写"
                    : action === "restore"
                      ? "已还原成官方原文"
                      : action === "disable"
                        ? "已关掉"
                        : "知道了") +
                  "：" +
                  name +
                  "（全局）",
              );
              return true;
            })
            .catch(function (e) {
              if (mountedRef.current) showSectionMessage("失败：" + ((e && e.message) || String(e)));
              return false;
            })
            .then(function (result) {
              sectionWriting = false;
              if (mountedRef.current) setSectionsBusy(false);
              return result;
            });
        }

        function send(payload, okText) {
          if (libraryWriting) return Promise.resolve(null);
          libraryWriting = true;
          ++listRequest;
          var { setList, setBusy, setErr, setEdit, mountedRef, flash, edit } = getState();
          if (payload.action === "upsert" && edit) payload = Object.assign({}, payload, { expectedRevision: edit.isNew ? null : edit.revision });
          setBusy(true);
          return request(ROUTE_EDIT, "POST", payload)
            .then(function (d) {
              if (!mountedRef.current) return null;
              load();
              loadPresets(true);
              setErr(null);
              flash(okText);
              setEdit(null);
              return null;
            })
            .catch(function (e) {
              if (!mountedRef.current) return;
              var m = (e && e.message) || String(e);
              setErr(m);
              flash("保存失败：" + m);
            })
            .then(function () {
              libraryWriting = false;
              if (mountedRef.current) setBusy(false);
            });
        }

        function cancelImport() {
          var { setImportPreview, setTransferError, transferBusyRef, transferRequestRef } = getState();
          if (!transferBusyRef.current) {
            transferRequestRef.current++;
            setImportPreview(null);
            setTransferError(null);
          }
        }

        function clearTransferStatus() {
          var { setTransferError, setImportResult } = getState();
          setTransferError(null);
          setImportResult(null);
        }

        function reportImportError(error) {
          var { setImportPreview, setTransferError, setImportResult, transferBusyRef } = getState();
          if (!transferBusyRef.current) {
            setImportPreview(null);
            setImportResult(null);
            setTransferError(error);
          }
        }
        return {
          load,
          toggleEnabled,
          loadApplySessions,
          applySavedPreset,
          loadSections,
          loadPresets,
          previewImport,
          previewTemplate,
          commitImport,
          reloadLibrary,
          doPreset,
          saveDraft,
          applySection,
          send,
          cancelImport,
          clearTransferStatus,
          reportImportError,
          selectPreset,
          controlsValue,
          stageControls,
          previewControls,
          previewConfig,
        };
      }
      return { createActions: createActions, presetById: presetById };
    }
    return { create: create };
  },
});
