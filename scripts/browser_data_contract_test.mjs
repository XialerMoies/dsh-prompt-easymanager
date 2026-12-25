import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serializePresetBundle } from './lib/preset-transfer.mjs';
import { prepareDataFiles, cleanupDataFiles, validateDataTarget } from './lib/browser-data-files.mjs';
import { browserDataRegression } from './lib/browser-data-regression.mjs';
const dir = mkdtempSync(join(tmpdir(), 'dpe-data-contract-'));
try {
  assert.throws(() => validateDataTarget('https://example.com/'), /本地/);
  assert.throws(() => validateDataTarget('http://127.0.0.1:3080/path'), /根页面/);
  assert.equal(validateDataTarget('http://127.0.0.1:3080/'), 'http://127.0.0.1:3080/');
  const fixture = { type: 'files', downloaded: join(dir, 'download.md'), marker: 'browser-data-123', name: '测试组合', body: 'line\n{{literal}} <b>text</b>\n', rewrite: 'rewrite', tag: 'test:section' };
  const markdown = serializePresetBundle({ preset: { name: fixture.name, prompts: [fixture.marker], selection: { listed: [fixture.tag], excluded: [], known: [fixture.tag], sections: {} } },
    prompts: [{ id: fixture.marker, name: fixture.name + '正文', text: fixture.body, mode: 'append', category: 'other', order: 950 }],
    sectionOverrides: { [fixture.tag]: { action: 'replace', text: fixture.rewrite } } });
  writeFileSync(fixture.downloaded, markdown);
  const result = prepareDataFiles(fixture);
  assert.equal(result.verified, true);
  assert.match(readFileSync(result.files.conflict, 'utf8'), /文件冲突正文/);
  assert.equal(readFileSync(result.files.invalid, 'utf8'), '# 普通文档\n不含预设元数据。\n');
  cleanupDataFiles(result.files);
  assert(!existsSync(result.files.conflict));
  assert(existsSync(fixture.downloaded), '不会删除浏览器管理的下载或用户其他文件');
  writeFileSync(fixture.downloaded, markdown.replace('line', 'damaged'));
  assert.throws(() => prepareDataFiles(fixture), /正文/);
  assert.throws(() => cleanupDataFiles({ conflict: fixture.downloaded }), /目录/);
  const touched = [];
  const blocked = browserDataRegression({ page: {}, second: {}, evaluate: async (_tab, fn) => {
    touched.push(fn.toString()); return true;
  }, reload: () => { throw new Error('已有草稿时不应刷新页面'); } });
  let step = await blocked.next();
  while (!step.done) step = await blocked.next();
  assert.equal(step.value.ok, false);
  assert.match(step.value.error, /已有草稿/);
  assert.equal(touched.length, 1, '前置保护失败后不清空用户草稿或请求写入');
  console.log('浏览器数据驱动：本地目标限制、真实文件校验、冲突夹具及定点清理通过');
} finally { rmSync(dir, { recursive: true, force: true }); }
