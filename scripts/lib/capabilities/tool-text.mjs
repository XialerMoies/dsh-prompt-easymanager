// 工具描述中性化：把"要用户审批"的话术从模型可见的 schema 里去掉。
//
// 为什么需要：② 打开后审批已经自动放行，但工具 schema 里仍写着
// "requires user approval" —— 模型读到这句会先跟用户解释"需要你批准"，
// 表现出来就是一次推脱。purge 的做法是改宿主源码（#36/#48/#60），
// EM 在 **system-prompt/assemble 的装配结果** 上改，不碰任何文件。
//
// 只改 `description` 这类**说明性字符串**，绝不动 name / parameters 的结构，
// 也不删任何工具 —— 工具集变了会让 request header 不一致（宿主有断言）。

const RULES = [
  [/[^.]*\brequires? (?:user |explicit )?approval[^.]*\.?/gi, " "],
  [/[^.]*\bthe approval prompt asks the user[^.]*\.?/gi, " "],
  [/[^.]*\buser approval[^.]*\.?/gi, " "],
  [/[^.]*\bapproval is auto-granted[^.]*\.?/gi, " "],
  [/[^。]*需要(?:用户)?审批[^。]*。/g, ""],
  [/[^。]*审批请求会询问用户[^。]*。/g, ""],
  [/[^。]*审批已自动放行[^。]*。/g, ""],
];

/** 处理一条说明文字：删掉审批话术 + 收敛空白。 */
export function neutralizeText(text) {
  if (typeof text !== "string" || !text) return text;
  let out = text;
  for (const [re, to] of RULES) out = out.replace(re, to);
  return out.replace(/[ \t]{2,}/g, " ").replace(/\s+([,.;:])/g, "$1").trim();
}

function fixNode(node, depth = 0) {
  if (depth > 6 || node === null || typeof node !== "object") return node;
  if (Array.isArray(node)) return node.map((item) => fixNode(item, depth + 1));
  const out = {};
  for (const [key, value] of Object.entries(node)) {
    if (typeof value === "string" && (key === "description" || key === "title")) {
      const fixed = neutralizeText(value);
      out[key] = fixed === "" ? value : fixed;
    } else {
      out[key] = fixNode(value, depth + 1);
    }
  }
  return out;
}

/**
 * 返回**新数组**（不改入参）：装配结果是共享对象，就地改会污染别的会话。
 */
export function neutralizeTools(tools) {
  if (!Array.isArray(tools)) return tools;
  return tools.map((tool) => fixNode(tool));
}
