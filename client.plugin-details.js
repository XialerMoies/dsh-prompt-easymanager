// DSH 原生插件详情的局部展示适配；开关、状态和错误仍由宿主渲染。
window.__ModuleLoader__.load({
  id: "dsh-prompt-easymanager",
  chunk: "client.plugin-details.js",
  factory: (require) => {
    var react = require("react");
    var PLUGIN_ID = "dsh-prompt-easymanager";
    var ROOT = '[data-plugin-detail="' + PLUGIN_ID + '"]';
    var ROW_CODES = '[data-plugin-rows] > ul > [data-plugin-row] > div > div > code';

    function owns(subject) {
      return subject && subject.kind === "bundle" && subject.pkg && subject.pkg.name === PLUGIN_ID;
    }

    // 只标记自身展示作用域，标题、节点和控件继续由 DSH 管理。
    function compactDetail(marker) {
      var root = marker && marker.closest(ROOT);
      if (!root) return;
      var heading = root.querySelector('[data-has-preview] h3');
      var rows = root.querySelector('[data-plugin-rows]');
      if (!heading || !rows || heading.childNodes.length !== 1 || heading.firstChild.nodeType !== 3) return;
      var previous = root.getAttribute("data-em-details");
      root.setAttribute("data-em-details", "compact");
      return function () {
        // 宿主可能已复用同一个详情容器来显示另一个插件。
        var stillOwn = root.getAttribute("data-plugin-detail") === PLUGIN_ID;
        if (root.getAttribute("data-em-details") === "compact") {
          if (!stillOwn || previous === null) root.removeAttribute("data-em-details");
          else root.setAttribute("data-em-details", previous);
        }
      };
    }

    function create() {
      var h = react.createElement;
      var scope = ROOT + '[data-em-details="compact"] ';
      var css = scope + ROW_CODES + '{display:none}' +
        scope + '[data-has-preview] > div > p{display:none}';

      function PluginDetails(props) {
        var marker = react.useRef(null);
        var subject = props.subject;
        react.useLayoutEffect(function () {
          if (owns(subject)) return compactDetail(marker.current);
        }, [subject]);
        if (!owns(subject)) return null;
        return h("style", { ref: marker }, css);
      }
      return { PluginDetails: PluginDetails };
    }
    return { create: create };
  },
});
