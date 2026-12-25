// Browser workflow shared by the CLI and the built-in browser. Disk I/O is yielded
// to the driver; all product actions use the real controls, routes and file input.
export async function* browserDataRegression({ page, second, evaluate, reload }) {
  const report = { ok: false, checks: [], cleanupErrors: [], modelCalls: 0 };
  const marker = `browser-data-${Date.now()}`;
  const name = `浏览器数据回归-${marker}`;
  const body = `临时正文 ${marker}\n第二行 {{placeholder}} <b>普通文本</b>\n`;
  const rewrite = `临时改写 ${marker}`;
  const stable = value => JSON.stringify((function sort(v) {
    return Array.isArray(v) ? v.map(sort) : v && typeof v === "object"
      ? Object.fromEntries(Object.keys(v).sort().map(k => [k, sort(v[k])])) : v;
  })(value));
  const check = (label, value) => { if (!value) throw new Error(label); report.checks.push(label); };
  const api = (route, body) => evaluate(page, async ({ route, body }) => {
    const response = await fetch('/api/prompt-easymanager/' + route, {
      cache: 'no-store', signal: AbortSignal.timeout(10000),
      ...(body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    });
    const data = await response.json();
    if (!response.ok || data.ok === false) throw new Error(`${route} HTTP ${response.status}: ${data.error}`);
    return data;
  }, { route, body });
  const role = (tab, kind, text) => tab.playwright.getByRole(kind, { name: text, exact: true });
  const click = (tab, text) => role(tab, 'button', text).click();
  const wait = async (fn, label) => {
    const started = Date.now();
    while (Date.now() - started < 12000) { if (await fn()) return; await new Promise(r => setTimeout(r, 100)); }
    throw new Error('等待超时：' + label);
  };
  const text = tab => tab.playwright.locator('body').innerText();
  const manager = async tab => {
    await click(tab, '提示词管理');
    await role(tab, 'tab', '预设').click();
    await wait(() => role(tab, 'button', '选择提示词预设').isEnabled(), '预设可用');
  };
  const select = async (tab, title) => {
    await click(tab, '选择提示词预设');
    await role(tab, 'menuitem', title).click();
    await wait(async () => await role(tab, 'textbox', '预设名称').evaluate(el => el.value) === title, '选择独立预设');
  };
  const more = async (tab, item) => {
    await click(tab, '更多预设操作');
    await role(tab, 'menuitem', item).click();
  };
  const upload = async path => {
    const chooser = page.playwright.waitForEvent('filechooser', { timeout: 12000 });
    await more(page, '导入预设（Markdown）');
    await (await chooser).setFiles([path]);
  };
  const saved = async (id, expected) => wait(async () => {
    const state = await api('state'); return expected(state.presets[id]);
  }, '服务端保存');
  const cancelPreset = async tab => {
    await tab.playwright.locator('.dpe-page-footer').getByRole('button', { name: '取消', exact: true }).click();
    await click(tab, '放弃修改');
  };
  let before, tag, id, files, downloaded, ownsPages = false, createdPrompt = false, createdRewrite = false;
  try {
    for (const tab of [page, second]) {
      const dirty = await evaluate(tab, () => !!sessionStorage.getItem('dpe:drafts:v1:editor'));
      if (dirty) throw new Error('测试页已有草稿，请使用两个新的临时标签页');
    }
    ownsPages = true;
    before = { state: await api('state'), library: await api('edit'), sections: await api('sections') };
    tag = (before.sections.untouched || []).map(x => x.name).find(key =>
      !before.sections.globalOverrides?.[key] && Object.values(before.state.presets).every(p =>
        !(p.selection?.listed || []).includes(key) && !p.selection?.sections?.[key]));
    if (!tag) throw new Error('没有不影响用户正文和引用的测试段落');
    await api('edit', { action: 'upsert', prompt: { id: marker, name: name + '正文', category: 'other', mode: 'append', order: 950, text: body } });
    createdPrompt = true;
    await api('sections', { action: 'replace', name: tag, text: rewrite }); createdRewrite = true;
    const result = await api('presets', { action: 'save', name, prompts: [marker], selection: {
      listed: [tag], excluded: [], sections: {}, known: before.sections.availableNative || [],
    } });
    id = result.id;
    await reload(page); await manager(page); await select(page, name);
    const download = page.playwright.waitForEvent('download', { timeout: 15000 });
    await more(page, '导出当前预设（Markdown）');
    downloaded = await (await download).path();
    if (!downloaded) throw new Error('未取得实际下载文件');
    const disk = yield { type: 'files', downloaded, marker, name, body, rewrite, tag };
    if (!disk?.verified || !disk.files) throw new Error('驱动未验证下载正文或准备导入文件');
    files = disk.files;
    check('真实下载保留正文、换行、占位符及改写', disk.verified);
    await upload(downloaded);
    await wait(async () => (await text(page)).includes('导入预览'), '往返导入预览');
    check('导入预览不写入', Object.keys((await api('state')).presets).length === Object.keys(before.state.presets).length + 1);
    const copyName = await role(page, 'textbox', '导入预设名称').evaluate(el => el.value);
    check('重名生成独立名称', copyName !== name && copyName.startsWith(name));
    await click(page, '导入');
    await wait(async () => Object.keys((await api('state')).presets).length === Object.keys(before.state.presets).length + 2, '往返导入完成');
    await select(page, name); await select(page, copyName);
    check('同内容原记录和导入副本均可管理', true);
    await upload(files.invalid);
    await wait(async () => (await text(page)).includes('不是 dsh 提示词预设文件'), '坏文件报错');
    check('坏文件未写入', Object.keys((await api('state')).presets).length === Object.keys(before.state.presets).length + 2);
    await upload(files.conflict);
    await wait(async () => (await text(page)).includes('内容冲突：2 项'), '有效文件恢复及冲突预览');
    check('坏文件后可重新导入', !(await text(page)).includes('不是 dsh 提示词预设文件'));
    await role(page, 'button', '处理冲突：' + name + '正文 · ' + marker).click();
    await role(page, 'menuitem', '覆盖本地').click();
    await wait(async () => (await text(page)).includes('我已核对共享正文变化及受影响的预设'), '共享覆盖确认');
    check('共享覆盖未确认时不可导入', !await role(page, 'button', '导入').isEnabled());
    await role(page, 'button', '处理冲突：' + name + '正文 · ' + marker).click();
    await role(page, 'menuitem', '另存副本').click();
    await wait(() => role(page, 'button', '导入').isEnabled(), '恢复安全导入选择');
    await reload(second); await manager(second); await select(second, name);
    await role(second, 'textbox', '预设名称').fill(name + '-其他页');
    await second.playwright.locator('.dpe-page-footer').getByRole('button', { name: '保存', exact: true }).click();
    await wait(async () => Object.values((await api('state')).presets).some(p => p.name === name + '-其他页'), '其他页保存');
    await click(page, '导入');
    await wait(async () => (await text(page)).includes('本地内容或文件已变化'), '拒绝过期预览');
    check('过期导入预览被拒绝', true);
    await click(page, '导入');
    await wait(async () => Object.keys((await api('state')).presets).length === Object.keys(before.state.presets).length + 3, '冲突导入完成');
    const state = await api('state'), library = await api('edit');
    const importedPrompt = library.prompts.find(p => p.id.startsWith(marker) && p.id !== marker);
    check('冲突正文另存副本并被新预设引用', importedPrompt?.text === '文件冲突正文' && Object.values(state.presets).some(p => p.prompts.includes(importedPrompt.id)));
    check('冲突改写复用本地', (await api('sections')).globalOverrides[tag].text === rewrite);
    check('导入未改变全局和会话绑定', stable(state.global) === stable(before.state.global) && stable(state.assignments) === stable(before.state.assignments));
    // Use the unchanged imported record for a same-ID selection conflict.
    await select(page, copyName); await select(second, copyName);
    const openTags = async tab => {
      const summary = tab.playwright.locator('summary').filter({ hasText: /^选择提示词$/ });
      if (await summary.evaluate(el => !el.parentElement.open)) await summary.click();
    };
    await openTags(page); await openTags(second);
    // Locate by visible label/title, never by checkbox ordinal.
    const toggle = (tab, value) => evaluate(tab, ({ value }) => {
      const input = [...document.querySelectorAll('input[type=checkbox]')].find(el => el.getClientRects().length && el.closest('[title]')?.title.includes(value));
      if (!input) throw new Error('缺少测试 tag：' + value); input.click();
    }, { value });
    await toggle(page, marker); await toggle(second, tag + ' · 改写');
    await page.playwright.locator('.dpe-page-footer').getByRole('button', { name: '保存', exact: true }).click();
    const copyId = Object.entries(state.presets).find(([, p]) => p.name === copyName)[0];
    await saved(copyId, p => p.prompts.length === 0);
    await second.playwright.locator('.dpe-page-footer').getByRole('button', { name: '保存', exact: true }).click();
    await wait(async () => (await text(second)).includes('内容已被其他页面或程序修改'), '过期保存拒绝');
    check('同 ID 旧草稿不能覆盖新保存', (await api('state')).presets[copyId].selection.listed.includes(tag));
    await click(second, '重新读取（保留草稿）');
    await cancelPreset(second);
    check('并发失败后保留草稿且可放弃恢复', true);
    await select(page, copyName);
    await role(page, 'textbox', '预设名称').fill(name + '-未保存');
    await role(page, 'tab', '提示词库').click(); await role(page, 'tab', '预设').click();
    check('切页保留名称草稿', await role(page, 'textbox', '预设名称').evaluate(el => el.value) === name + '-未保存');
    const oldOrigin = await evaluate(page, () => performance.timeOrigin);
    await reload(page); await manager(page);
    check('整页刷新后恢复名称草稿', await evaluate(page, () => performance.timeOrigin) !== oldOrigin && await role(page, 'textbox', '预设名称').evaluate(el => el.value) === name + '-未保存');
    await cancelPreset(page);
    await role(page, 'tab', '提示词库').click();
    await role(page, 'button', new RegExp('^' + name + '正文 ' + marker + ' 追加')).click();
    await click(page, '编辑'); await role(page, 'textbox', '提示词正文').fill(marker + '-个人草稿');
    await role(page, 'tab', '系统改写').click();
    await role(page, 'searchbox', '搜索系统段落').fill(tag);
    await role(page, 'button', new RegExp(tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ' 已改写')).click();
    await click(page, '编辑'); await role(page, 'textbox', '改写系统提示词').fill(marker + '-系统草稿');
    await reload(page); await manager(page); await role(page, 'tab', '提示词库').click();
    check('整页刷新恢复个人正文草稿', await role(page, 'textbox', '提示词正文').evaluate(el => el.value) === marker + '-个人草稿');
    await role(page, 'tab', '系统改写').click();
    check('整页刷新恢复系统改写草稿', await role(page, 'textbox', '改写系统提示词').evaluate(el => el.value) === marker + '-系统草稿');
    await click(page, '取消'); await role(page, 'tab', '个人提示词').click(); await click(page, '取消');
    check('取消后清除正文草稿', !await evaluate(page, () => sessionStorage.getItem('dpe:drafts:v1:editor')));
  } catch (error) { report.error = error.message; }
  finally {
    const clean = async (label, fn) => { try { await fn(); } catch (e) { report.cleanupErrors.push(label + ': ' + e.message); } };
    if (before) {
      await clean('清理临时预设', async () => {
        for (const [key, p] of Object.entries((await api('state')).presets)) if (p.name.startsWith(name)) await api('presets', { action: 'delete', id: key });
      });
      if (createdPrompt) await clean('清理临时正文', async () => {
        for (const p of (await api('edit')).prompts) if (p.id.startsWith(marker)) await api('edit', { action: 'delete', id: p.id });
      });
      if (createdRewrite) await clean('清理临时改写', async () => {
        const current = (await api('sections')).globalOverrides[tag];
        if (current?.text !== rewrite) throw new Error('测试段落被外部修改，保留现场');
        await api('sections', { action: 'delete', name: tag });
      });
      await clean('核对恢复基线', async () => {
        const state = await api('state'), library = await api('edit'), sections = await api('sections');
        for (const [label, a, b] of [['预设', state.presets, before.state.presets], ['全局', state.global, before.state.global],
          ['会话绑定', state.assignments, before.state.assignments], ['正文', library.prompts, before.library.prompts], ['改写', sections.globalOverrides, before.sections.globalOverrides]]) {
          if (stable(a) !== stable(b)) throw new Error(label + '与测试前不同');
        }
        report.restored = true;
      });
    }
    // Fresh temporary pages only. Do not clear arbitrary user storage.
    for (const tab of ownsPages ? [page, second] : []) await clean('清理临时页面草稿', async () => {
      await evaluate(tab, () => sessionStorage.removeItem('dpe:drafts:v1:editor'));
      await reload(tab);
    });
    yield { type: 'cleanup-files', files, downloaded };
  }
  report.ok = !report.error && report.cleanupErrors.length === 0 && report.restored === true;
  return report;
}
