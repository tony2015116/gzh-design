import test from 'node:test';
import assert from 'node:assert/strict';
import { findFacts, findKeyChanges } from '../src/ai/keyFacts';

const ARTICLE = `# 河边的小店，开了十二年

12月3日那天，我又去了河边那家面馆。老板姓周，店开了十二年，门口的招牌换过三次。

他说过一句话，我一直记得：“慢慢来，比较快。”

周末早上六点就排起了队，一碗面 18 元，十二年只涨过一次价。

后来我才知道，这家店的回头客占了七成以上。`;

test('认得日期、时间、阿拉伯和中文数字、引语', () => {
  const facts = findFacts(ARTICLE).map((fact) => `${fact.kind}:${fact.text}`);
  for (const want of ['date:12月3日', 'number:十二年', 'number:三次', 'quote:“慢慢来，比较快。”', 'time:早上六点', 'number:18 元', 'number:七成']) {
    assert.ok(facts.includes(want), `应该认出 ${want}，实际：${facts.join(' / ')}`);
  }
});

test('不把「慢一点」「一个人」之类当成数字和时间', () => {
  const facts = findFacts('慢一点，反而更快。他一直一个人吃饭，想一想。').map((fact) => fact.text);
  assert.deepEqual(facts, []);
});

test('链接、图片地址、代码和编号标题里的数字不算', () => {
  const facts = findFacts('# 01 | 开头\n\n![图](https://x.com/2024/12/a.png) 见 [第 3 篇](https://x.com/p/12) 和 `v2.1`').map((fact) => fact.text);
  assert.deepEqual(facts, ['3 篇']);
});

test('报出被改和被删的关键内容，以及改成了什么', () => {
  const edited = ARTICLE
    .replace('12月3日那天', '12月5日那天')
    .replace('店开了十二年', '店开了很多年')
    .replace('“慢慢来，比较快。”', '“慢一点，反而更快。”')
    .replace('周末早上六点就排起了队', '周末一大早就排起了长队');
  const changes = findKeyChanges(ARTICLE, edited);
  const byBefore = Object.fromEntries(changes.map((change) => [change.before, change]));
  assert.equal(byBefore['12月3日'].after, '12月5日');
  assert.equal(byBefore['十二年'].kind, 'number');
  assert.ok(byBefore['十二年'].after.includes('很多年'));
  assert.equal(byBefore['“慢慢来，比较快。”'].after, '“慢一点，反而更快。”');
  assert.ok(byBefore['早上六点'], '早上六点被改了');
  // 没动的不报
  assert.ok(!byBefore['18 元'] && !byBefore['七成'] && !byBefore['三次']);
  // 改后的位置能对上
  for (const change of changes) if (change.after) assert.equal(edited.slice(change.fromB, change.toB), change.after);
});

test('整句删掉时 after 为空', () => {
  const changes = findKeyChanges('他说：“慢慢来。”\n\n下一段', '下一段');
  assert.equal(changes.length, 1);
  assert.equal(changes[0].after, '');
  assert.equal(changes[0].fromB, changes[0].toB);
});

test('只改了别处时不报', () => {
  assert.deepEqual(findKeyChanges('12月3日去了面馆，很好吃。', '12月3日去了面馆，非常好吃。'), []);
});
