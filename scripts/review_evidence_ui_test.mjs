import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
let factory, data, cursor;
const React = { createElement: (type, props, ...children) => ({ type, props: props || {}, children: children.flat(Infinity) }),
  useState(initial) { return [cursor++ === 0 ? data : initial, () => {}]; }, useRef: value => ({ current: value }), useEffect() {} };
runInNewContext(readFileSync(new URL('../client.page.review.js', import.meta.url), 'utf8'), { window: { __ModuleLoader__: { load(reg) { factory = reg.factory; } } } });
const box = factory(() => React).create({ ui: {}, style: {}, route: {}, label: x => x });
const renderNodes = (boundary, comparison) => {
  cursor = 0; data = { status: 'native', evidence: { assembly: { note: 'candidate' }, comparison, request: { updateBoundary: boundary }, reply: {} } };
  const walk = el => !el || typeof el !== 'object' ? [] : [el, ...(el.children || []).flatMap(walk)];
  return walk(box.ReviewBlock({}));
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
