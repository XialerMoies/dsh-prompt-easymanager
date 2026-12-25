import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
let factory, data, cursor;
const React = { createElement: (type, props, ...children) => ({ type, props: props || {}, children: children.flat(Infinity) }),
  useState(initial) { return [cursor++ === 0 ? data : initial, () => {}]; }, useRef: value => ({ current: value }), useEffect() {} };
runInNewContext(readFileSync(new URL('../client.page.review.js', import.meta.url), 'utf8'), { window: { __ModuleLoader__: { load(reg) { factory = reg.factory; } } } });
const box = factory(() => React).create({ ui: {}, style: {}, route: {}, label: x => x });
const render = boundary => {
  cursor = 0; data = { status: 'native', evidence: { assembly: { note: 'candidate' }, request: { updateBoundary: boundary }, reply: {} } };
  const walk = el => !el || typeof el !== 'object' ? [] : [el, ...(el.children || []).flatMap(walk)];
  return walk(box.ReviewBlock({})).filter(el => el.props.key === 'boundary').flatMap(el => el.children).join('');
};
assert.equal(render({ reminderCount: 0 }), '');
assert.match(render({ reminderCount: 1, systemPresent: false }), /无法判断提醒来源/);
assert.doesNotMatch(render({ reminderCount: 1, systemPresent: false }), /首轮 system 仍保留|和 system 消息/);
assert.match(render({ reminderCount: 1, systemPresent: true }), /和 system 消息/);
assert.doesNotMatch(render({ reminderCount: 1, systemPresent: true }), /当前连接把|能核对传输/);
console.log('核对页提醒边界：无标记、含标记与有无 system 的显示通过');
