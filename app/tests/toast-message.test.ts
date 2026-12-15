import test from 'node:test';
import assert from 'node:assert/strict';
import { splitToastMessage } from '../src/components/ui/toastMessage';

test('提示说明：「· 」开头的行合成列表，其余是段落', () => {
  assert.deepEqual(splitToastMessage('公众号富文本已复制到剪贴板。'), [{ kind: 'p', text: '公众号富文本已复制到剪贴板。' }]);
  assert.deepEqual(splitToastMessage('· 本机图片 1 张：新传 1 张\n· 你的正文还是本机图片'), [{ kind: 'ul', items: ['本机图片 1 张：新传 1 张', '你的正文还是本机图片'] }]);
  assert.deepEqual(splitToastMessage('有 2 处要核对\n\n· 第一处\n· 第二处\n打开发布前检查看详情'), [
    { kind: 'p', text: '有 2 处要核对' },
    { kind: 'ul', items: ['第一处', '第二处'] },
    { kind: 'p', text: '打开发布前检查看详情' },
  ]);
});
