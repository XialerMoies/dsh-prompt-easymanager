window.__ModuleLoader__.load({
  id: "dsh-prompt-easymanager", chunk: "client.drafts.js",
  factory: () => ({ create: function () {
    var prefix = "dpe:drafts:v1:", maxBytes = 2 * 1024 * 1024, lifetime = 7 * 86400000;
    function storage() { return window.sessionStorage; }
    return {
      read: function (name) {
        try {
          var raw = storage().getItem(prefix + name);
          if (!raw) return null;
          var data = JSON.parse(raw);
          if (raw.length * 2 > maxBytes || data.schema !== 1 || !Number.isFinite(data.at) || data.at > Date.now() + 60000 || Date.now() - data.at > lifetime || !data.value || typeof data.value !== "object" || Array.isArray(data.value)) {
            storage().removeItem(prefix + name); return null;
          }
          return data.value;
        } catch { return null; }
      },
      write: function (name, value) {
        try {
          if (!value) { storage().removeItem(prefix + name); return null; }
          var raw = JSON.stringify({ schema: 1, at: Date.now(), value: value });
          if (raw.length * 2 > maxBytes) throw new Error("草稿超过本地恢复容量");
          storage().setItem(prefix + name, raw); return null;
        } catch { return "浏览器无法备份草稿；刷新或关闭前请保存。"; }
      },
    };
  } }),
});
