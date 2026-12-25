import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve, basename } from 'node:path';
import { parsePresetBundle, serializePresetBundle } from './preset-transfer.mjs';

export function validateDataTarget(input) {
  let url;
  try { url = new URL(input); } catch { throw new Error('请设置明确的本地 DSH_URL 或 CDP 地址'); }
  if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) || url.username || url.password) throw new Error('仅支持明确的本地 DSH 地址');
  if (url.pathname !== '/' || url.search || url.hash) throw new Error('请指定 DSH 根页面');
  return url.href;
}
export function prepareDataFiles(fixture) {
  const bundle = parsePresetBundle(readFileSync(fixture.downloaded, 'utf8'));
  assert.equal(bundle.preset.name, fixture.name, '下载的预设名称');
  assert.equal(bundle.preset.prompts.length, 1, '个人正文数量');
  assert.equal(bundle.preset.prompts[0].text, fixture.body, '下载正文保持原样');
  assert.equal(bundle.preset.sectionOverrides[fixture.tag]?.text, fixture.rewrite, '改写正文保持原样');
  assert.deepEqual(bundle.preset.selection.listed, [fixture.tag], '选用改写保持原样');
  const directory = mkdtempSync(join(tmpdir(), 'dpe-browser-data-'));
  const files = { directory, conflict: join(directory, 'conflict.md'), invalid: join(directory, 'invalid.md') };
  try {
    bundle.preset.prompts[0].text = '文件冲突正文';
    bundle.preset.sectionOverrides[fixture.tag].text = '文件冲突改写';
    writeFileSync(files.conflict, serializePresetBundle({ preset: bundle.preset, prompts: bundle.preset.prompts,
      sectionOverrides: bundle.preset.sectionOverrides, dshVersion: bundle.dshVersion }));
    writeFileSync(files.invalid, '# 普通文档\n不含预设元数据。\n');
    return { verified: true, files };
  } catch (error) { cleanupDataFiles(files); throw error; }
}
export function cleanupDataFiles(files) {
  if (!files) return;
  const root = resolve(files.directory || '');
  if (dirname(root) !== resolve(tmpdir()) || !basename(root).startsWith('dpe-browser-data-')) throw new Error('不属于测试临时目录');
  for (const key of ['conflict', 'invalid']) {
    if (resolve(files[key] || '') !== join(root, key + '.md')) throw new Error('测试文件超出目录');
  }
  for (const key of ['conflict', 'invalid']) rmSync(files[key], { force: true });
  // Refuse to remove a directory containing unexpected files.
  rmdirSync(root);
}
