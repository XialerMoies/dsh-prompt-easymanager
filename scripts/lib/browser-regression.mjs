// Self-contained page suite, serialized for both external and built-in CDP.
// No model calls, runtime switches, user-preset edits, or fetch monkeypatches.
export async function browserRegression() {
  const report = { ok: false, transport: "cdp", origin: location.origin, checks: [], cleanupErrors: [] };
  const base = "/api/prompt-easymanager/";
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  const visible = el => !!el && el.getClientRects().length > 0 && !el.closest("[hidden]");
  const all = selector => [...document.querySelectorAll(selector)].filter(visible);
  const button = name => all("button").find(b => b.getAttribute("aria-label") === name || b.innerText.trim() === name);
  const wait = async (fn, label) => {
    const start = Date.now();
    while (Date.now() - start < 8000) { const result = await fn(); if (result) return result; await pause(100); }
    throw new Error(`等待超时：${label}`);
  };
  const click = async name => {
    const el = await wait(() => button(name), name);
    if (el.disabled) throw new Error(`按钮不可用：${name}`);
    el.click(); await pause(100);
  };
  const api = async (path, body) => {
    const res = await fetch(base + path, { cache: "no-store", signal: AbortSignal.timeout(8000),
      ...(body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
    const data = await res.json();
    if (!res.ok || data.ok === false) throw new Error(`${path} HTTP ${res.status}：${data.error || data.outcome}`);
    return data;
  };
  const check = (name, condition) => { if (!condition) throw new Error(name); report.checks.push(name); };
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const picker = () => button("选择这个会话的提示词预设") || button("选择新会话的提示词预设");
  const menu = () => all('[role="menuitem"]').map(el => ({ el, text: el.innerText.trim(), selected: !!el.querySelector('[data-icon*="check"]') }));
  const closeMenu = () => { const p = picker(); if (p?.getAttribute("aria-expanded") === "true") p.click(); };
  const openMenu = async () => {
    closeMenu(); await pause(100); await wait(picker, "会话选择器"); picker().click();
    await wait(() => menu().length, "预设菜单"); await pause(250); return menu();
  };
  const choose = async text => {
    const row = (await openMenu()).find(x => x.text === text);
    if (!row) throw new Error(`菜单缺少：${text}; 当前=${menu().map(x=>x.text).join("|")}`);
    row.el.click(); await pause(250); closeMenu();
  };
  const refresh = async () => { closeMenu(); await click("刷新提示词和预设状态"); await pause(350); };
  const editor = async id => {
    closeMenu(); await click("提示词管理");
    await wait(() => button("选择提示词预设") && !button("选择提示词预设").disabled, "预设页数据");
    await click("预设"); await click("选择提示词预设");
    const name = (await api("state")).presets[id]?.name;
    const row = await wait(() => menu().find(x => x.text === name), "临时预设");
    row.el.click();
    await wait(() => document.querySelector('[aria-label="预设名称"]')?.value === name, "编辑对象切换");
    const summary = all("summary").find(s => s.innerText.trim() === "选择提示词");
    if (!summary) throw new Error("缺少选择提示词区域");
    if (!summary.parentElement.open) summary.click();
    const native = all("summary").find(s => s.innerText.includes("高级编辑：原生段落"));
    if (native && !native.parentElement.open) native.click();
    await pause(150);
  };
  let original, originalSections, rewriteName, rewriteCreated = false, globalChanged = false;
  const created = [], touchedAssignments = new Set();
  try {
    original = await api("state"); originalSections = await api("sections");
    check("服务端预设签名可读", original.schemaVersion === 3 && Object.values(original.presets).every(p => typeof p.signature === "string" && typeof p.isNative === "boolean"));
    const top = all('button[aria-label="新建会话"]')[0];
    if (!top) throw new Error("缺少顶部新建入口");
    top.click(); await wait(picker, "顶部新建入口的选择器");
    check("顶部新建入口可打开选择器", true);
    if (button("打开侧边栏")) await click("打开侧边栏");
    const workspace = [...document.querySelectorAll("button[aria-label]")].find(b => /^在“.+”中新建会话$/.test(b.getAttribute("aria-label")));
    if (!workspace) throw new Error("缺少工作区新建入口");
    workspace.click(); await wait(picker, "工作区新建入口的选择器");
    check("工作区新建入口可打开选择器", true);
    const known = originalSections.availableNative || [];
    rewriteName = (originalSections.untouched || []).map(x => x.name).find(name => !originalSections.globalOverrides?.[name] && Object.values(original.presets).every(p => !(p.selection?.listed || []).includes(name) && !p.selection?.sections?.[name]));
    if (!rewriteName) throw new Error("没有不影响用户改写和引用的测试段落");
    const marker = `__browser-regression-${Date.now()}`;
    const otherName = known.find(name => name !== rewriteName);
    if (!otherName) throw new Error("缺少第二段原生段落，无法区分测试预设和原生入口");
    for (const [suffix, excluded] of [["pending", [otherName]], ["excluded", [rewriteName]]]) {
      const saved = await api("presets", { action: "save", name: `${marker}-${suffix}`, prompts: [], selection: { listed: [], excluded, known, sections: {} } });
      created.push(saved.id);
    }
    await api("sections", { action: "replace", name: rewriteName, text: marker }); rewriteCreated = true;
    globalChanged = true; await api("global", { enabled: true, presetId: created[0] });
    await refresh();
    const tempName = (await api("state")).presets[created[0]].name;
    // A unique assignment identifies the exact session that cleanup must restore.
    await choose(tempName);
    await wait(async () => {
      const now = await api("state");
      for (const [sid, value] of Object.entries(now.assignments)) if (value === created[0]) touchedAssignments.add(sid);
      return touchedAssignments.size > 0;
    }, "会话保存指定预设");
    check("会话指定预设与后端一致", true);
    const followText = (await openMenu()).find(x => x.text.startsWith("跟随全局（"))?.text;
    check("开启全局后显示跟随选项", !!followText); closeMenu();
    await choose(followText);
    await wait(async () => { const s = await api("state"); return [...touchedAssignments].every(sid => !Object.hasOwn(s.assignments, sid)); }, "跟随全局删除单独分配");
    check("跟随全局不等于原生覆盖", (await openMenu()).some(x => x.text === followText && x.selected)); closeMenu();
    await choose("系统提示词");
    await wait(async () => { const s = await api("state"); return [...touchedAssignments].every(sid => s.assignments[sid] === null); }, "会话原生覆盖");
    check("原生覆盖有明确选中标记", (await openMenu()).some(x => x.text === "系统提示词" && x.selected)); closeMenu();
    await api("global", { enabled: false, presetId: null }); await refresh();
    check("关闭全局后隐藏跟随选项", !(await openMenu()).some(x => x.text.startsWith("跟随全局（"))); closeMenu();
    await api("global", { enabled: true, presetId: created[0] }); await editor(created[0]);
    const tags = () => all("input[type=checkbox]").filter(x => x.closest("[title]")?.title.startsWith(rewriteName + " · "));
    await wait(() => tags().length === 2, "原生和改写两个独立 tag");
    check("独立改写默认未选、原生保留", !tags()[0].checked && tags()[1].checked);
    check("未选改写处于 pending 投影", (await api("sections")).pending.some(x => x.name === rewriteName && x.text === marker));
    tags()[0].click(); await wait(() => tags()[0]?.checked, "改写 tag 草稿");
    check("未保存的 tag 不影响实际投影", !(await api("sections")).applied.some(x => x.name === rewriteName));
    const save = all(".dpe-page-footer button").find(b => b.innerText.trim() === "保存");
    if (!save || save.disabled) throw new Error("预设保存按钮不可用");
    save.click();
    await wait(async () => (await api("sections")).applied.some(x => x.name === rewriteName && x.text === marker), "保存后应用改写");
    check("保存预设后改写进入装配投影", true);
    await api("global", { enabled: true, presetId: created[1] }); await editor(created[1]);
    await wait(() => tags().length === 2, "排除预设的 tag");
    check("仅取消原生不会选中改写", tags().every(x => !x.checked));
    const excluded = await api("sections");
    check("原生排除与改写选择相互独立", excluded.excludedSections.includes(rewriteName) && !excluded.applied.some(x => x.name === rewriteName));
  } catch (error) { report.error = error.message; }
  finally {
    const cleanup = async (label, action) => { try { await action(); } catch (e) { report.cleanupErrors.push(`${label}：${e.message}`); } };
    if (original) {
      await cleanup("核对临时分配", async () => {
        const now = await api("state");
        for (const [sid, id] of Object.entries(now.assignments)) if (created.includes(id)) touchedAssignments.add(sid);
      });
      for (const sid of touchedAssignments) await cleanup("恢复会话选择", () => api("assign", Object.hasOwn(original.assignments, sid) ? { sessionId: sid, presetId: original.assignments[sid] } : { sessionId: sid, follow: true }));
      if (globalChanged) await cleanup("恢复全局选择", () => api("global", original.global));
      for (const id of created) await cleanup("清理临时预设", () => api("presets", { action: "delete", id }));
      if (rewriteCreated) await cleanup("清理临时改写", () => api("sections", { action: "delete", name: rewriteName }));
      await cleanup("核对恢复结果", async () => {
        const now = await api("state"), sections = await api("sections");
        const before = Object.entries(original.presets).map(([id, p]) => [id, p.signature]).sort();
        const after = Object.entries(now.presets).map(([id, p]) => [id, p.signature]).sort();
        if (!same(original.global, now.global) || !same(Object.entries(original.assignments).sort(), Object.entries(now.assignments).sort()) || !same(before, after) || !same(originalSections?.globalOverrides, sections.globalOverrides)) throw new Error("配置未完全恢复，请检查报告");
        report.restored = true;
      });
      await cleanup("刷新清理后的界面", async () => {
        closeMenu(); await click("新建会话");
        await wait(picker, "清理后的会话选择器"); await refresh();
      });
    }
  }
  report.ok = !report.error && report.cleanupErrors.length === 0 && report.restored === true;
  return report;
}
