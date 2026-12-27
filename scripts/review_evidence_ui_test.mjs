import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
let factory, data, cursor;
const React = { createElement: (type, props, ...children) => ({ type, props: props || {}, children: children.flat(Infinity) }),
  useState(initial) { return [cursor++ === 0 ? data : initial, () => {}]; }, useRef: value => ({ current: value }), useEffect() {} };
runInNewContext(readFileSync(new URL('../client.page.review.js', import.meta.url), 'utf8'), { window: { __ModuleLoader__: { load(reg) { factory = reg.factory; } } } });
const box = factory(() => React).create({ ui: {}, style: {}, route: {}, label: x => x });
const renderNodes = (boundary, comparison, overrides = {}, props = {}) => {
  cursor = 0; data = { sessionId: 's1', status: 'native', evidence: { assembly: { note: 'candidate' }, comparison, request: { updateBoundary: boundary }, reply: {} }, ...overrides };
  const walk = el => !el || typeof el !== 'object' ? [] : [el, ...(el.children || []).flatMap(walk)];
  return walk(box.ReviewBlock(props));
};
const render = boundary => renderNodes(boundary).filter(el => el.props.key === 'boundary').flatMap(el => el.children).join('');
assert.equal(render({ reminderCount: 0 }), '');
assert.match(render({ reminderCount: 1, systemPresent: false }), /无法判断提醒来源/);
assert.doesNotMatch(render({ reminderCount: 1, systemPresent: false }), /首轮 system 仍保留|和 system 消息/);
assert.match(render({ reminderCount: 1, systemPresent: true }), /和 system 消息/);
assert.doesNotMatch(render({ reminderCount: 1, systemPresent: true }), /当前连接把|能核对传输/);
console.log('核对页提醒边界：无标记、含标记与有无 system 的显示通过');
const textAt = (nodes, key) => nodes.filter(el => el.props.key === key).flatMap(el => el.children).filter(value => typeof value === 'string').join('');
for (const [status, note] of [['matched', '段落一致'], ['different', '需要下一次调用'], ['unknown', '无法核对'], ['unobserved', '尚无调用']]) {
  const nodes = renderNodes({}, { status, note });
  assert.equal(textAt(nodes, 'comparison'), note, '明确显示当前装配与调用的关系');
  assert.match(nodes.find(el => el.props.key === 'comparison').props.title, /不含顺序、上下文、工具及网络报文/);
  assert.match(textAt(nodes, 'adherence'), /未验证/, '匹配正文不代表模型遵循');
}
const allText = nodes => nodes.flatMap(el => el.children.filter(value => typeof value === 'string')).join(' ');
for (const [status, note] of [['changed', '调用时配置与当前不同，待下次调用核对'], ['unchanged', '调用时配置与当前一致'], ['unknown', '此调用未记录配置版本']]) {
  const nodes = renderNodes({}, null, { presetId: 'p', presetName: '工作预设', source: 'session', evidence: { request: { id: 8, at: '2026-12-27T12:00:00Z' }, savedConfig: { status, note }, reply: { status: 'observed', text: 'reply body' } } });
  assert.match(allText(nodes), /工作预设/);
  assert.match(textAt(nodes, 'call-state'), new RegExp(note));
  const layers = nodes.filter(el => el.type === 'details' && el.props.className === 'dpe-review-evidence');
  assert.equal(layers.length, 3, '三层证据独立呈现');
  assert(layers.every(el => !el.props.open), '证据正文默认折叠');
  assert.match(textAt(nodes, 'adherence'), /未验证/, '配置版本相同也不代表模型遵循');
}
assert.match(allText(renderNodes({}, null)), /尚无调用记录/);
assert.match(allText(renderNodes({}, null, {}, { dirty: true, draftName: '新草稿' })), /有未保存修改：新草稿/);
assert.doesNotMatch(allText(renderNodes({}, null, { outdated: true })), /无额外内容|candidate/, '过期结果不继续展示装配证据');
console.log('独立检查页：摘要、配置差异、无调用、草稿、证据折叠与过期边界通过');
