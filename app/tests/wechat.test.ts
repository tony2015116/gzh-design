import test from 'node:test';
import assert from 'node:assert/strict';
import { createWechatClient, explain, fetchEgressIp } from '../desktop/wechat-core.mjs';
import { decodeDataUrl, isUploadReady, sniffMime } from '../src/services/wechatDraft';

type Call = { url: string; init: RequestInit };
const credentials = { appId: 'wx0123456789abcdef', secret: '0123456789abcdef0123456789abcdef' };

function fakeWechat(responses: Array<(call: Call) => unknown>) {
  const calls: Call[] = [];
  let clock = 0;
  const client = createWechatClient({
    fetch: async (url: string, init?: RequestInit) => {
      const call = { url, init: init ?? {} };
      calls.push(call);
      const next = responses.shift();
      if (!next) throw new Error(`unexpected request ${url}`);
      return new Response(JSON.stringify(next(call)), { status: 200 });
    },
    FormData,
    Blob,
    apiBase: 'https://wx.test',
    now: () => clock,
  });
  return { client, calls, tick: (ms: number) => { clock += ms; } };
}

const token = (value: string) => () => ({ access_token: value, expires_in: 7200 });
const file = { bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2]), mime: 'image/png', filename: 'a.png' };

test('stable token is requested once and reused until it expires', async () => {
  const { client, calls, tick } = fakeWechat([token('T1'), () => ({ url: 'http://mmbiz.qpic.cn/a' }), () => ({ url: 'http://mmbiz.qpic.cn/b' }), token('T2'), () => ({ url: 'http://mmbiz.qpic.cn/c' })]);
  assert.equal(await client.uploadContentImage(credentials, file), 'https://mmbiz.qpic.cn/a');
  await client.uploadContentImage(credentials, file);
  assert.equal(calls.filter((call) => call.url.includes('stable_token')).length, 1);
  const body = JSON.parse(String(calls[0].init.body));
  assert.deepEqual(body, { grant_type: 'client_credential', appid: credentials.appId, secret: credentials.secret, force_refresh: false });
  assert.match(calls[1].url, /\/cgi-bin\/media\/uploadimg\?access_token=T1$/);
  const form = calls[1].init.body as FormData;
  assert.equal((form.get('media') as File).name, 'a.png');
  tick(7200 * 1000);
  await client.uploadContentImage(credentials, file);
  assert.match(calls.at(-1)!.url, /access_token=T2$/);
});

test('an expired token is force-refreshed and the call retried once', async () => {
  const { client, calls } = fakeWechat([token('OLD'), () => ({ errcode: 40001, errmsg: 'invalid credential' }), token('NEW'), () => ({ media_id: 'COVER', url: 'u' })]);
  assert.deepEqual(await client.uploadCover(credentials, file), { mediaId: 'COVER', url: 'u' });
  assert.equal(JSON.parse(String(calls[2].init.body)).force_refresh, true);
  assert.match(calls[3].url, /add_material\?type=image&access_token=NEW$/);
});

test('draft payload matches the draft/add interface', async () => {
  const { client, calls } = fakeWechat([token('T'), () => ({ media_id: 'DRAFT' })]);
  const id = await client.addDraft(credentials, { title: '标题', author: '萝卜', digest: '', content: '<p>正文</p>', thumbMediaId: 'COVER', openComment: true });
  assert.equal(id, 'DRAFT');
  const article = JSON.parse(String(calls[1].init.body)).articles[0];
  assert.equal(article.title, '标题');
  assert.equal(article.thumb_media_id, 'COVER');
  assert.equal(article.need_open_comment, 1);
  assert.equal(article.article_type, 'news');
  assert.ok(String(calls[1].init.body).includes('正文'), 'Chinese is sent as UTF-8, not escaped');
});

test('saveDraft overwrites the previous draft when it still exists', async () => {
  const { client, calls } = fakeWechat([token('T'), () => ({ errcode: 0, errmsg: 'ok' })]);
  const article = { title: '标题', content: '<p>正文</p>', thumbMediaId: 'COVER' };
  assert.deepEqual(await client.saveDraft(credentials, article, 'OLD'), { mediaId: 'OLD', updated: true });
  assert.match(calls[1].url, /draft\/update/);
  const body = JSON.parse(String(calls[1].init.body));
  assert.equal(body.media_id, 'OLD');
  assert.equal(body.index, 0);
  assert.equal(body.articles.thumb_media_id, 'COVER');
});

test('saveDraft creates a new draft when the old one is gone, but not on other errors', async () => {
  const article = { title: '标题', content: '<p>正文</p>', thumbMediaId: 'COVER' };
  const gone = fakeWechat([token('T'), () => ({ errcode: 40007, errmsg: 'invalid media_id' }), () => ({ errcode: 40007, errmsg: 'invalid media_id' }), () => ({ media_id: 'NEW' })]);
  assert.deepEqual(await gone.client.saveDraft(credentials, article, 'OLD'), { mediaId: 'NEW', updated: false });
  assert.match(gone.calls[2].url, /draft\/get/);
  assert.match(gone.calls[3].url, /draft\/add/);

  // 草稿还在、更新却失败（比如正文不合法）：照实报错，不偷偷新建
  const invalid = fakeWechat([token('T'), () => ({ errcode: 45166, errmsg: 'invalid content' }), () => ({ news_item: [] })]);
  await assert.rejects(invalid.client.saveDraft(credentials, article, 'OLD'), /45166/);
  assert.equal(invalid.calls.length, 3);

  const fresh = fakeWechat([token('T'), () => ({ media_id: 'FIRST' })]);
  assert.deepEqual(await fresh.client.saveDraft(credentials, article), { mediaId: 'FIRST', updated: false });
});

test('errors explain what to do, including the IP to whitelist', async () => {
  const { client } = fakeWechat([() => ({ errcode: 40164, errmsg: 'invalid ip 203.0.113.7 ipv6 ::ffff:203.0.113.7, not in whitelist rid: x' })]);
  await assert.rejects(client.testConnection(credentials), /203\.0\.113\.7.*IP 白名单/);
  assert.match(explain(48001), /没有草稿箱接口权限/);
  assert.match(explain(40125), /AppSecret 不对/);
  await assert.rejects(createWechatClient({ fetch, FormData, Blob }).testConnection({ appId: '', secret: '' }), /还没有填写/);
});

test('image format sniffing and upload readiness', () => {
  assert.equal(sniffMime(new Uint8Array([0xff, 0xd8, 0xff])), 'image/jpeg');
  assert.equal(sniffMime(new Uint8Array([0x47, 0x49, 0x46, 0x38])), 'image/gif');
  assert.equal(sniffMime(new TextEncoder().encode('<?xml version="1.0"?><svg xmlns="x">')), 'image/svg+xml');
  assert.equal(isUploadReady('image/png', 500_000), true);
  assert.equal(isUploadReady('image/png', 2_000_000), false);
  assert.equal(isUploadReady('image/webp', 1000), false);
});

test('data URLs are decoded without fetch (the desktop CSP blocks fetching data:)', () => {
  const png = decodeDataUrl('data:image/png;base64,iVBORw0KGgo=');
  assert.equal(sniffMime(png), 'image/png');
  const svg = decodeDataUrl('data:image/svg+xml,%3Csvg%20xmlns%3D%22x%22%2F%3E');
  assert.equal(new TextDecoder().decode(svg), '<svg xmlns="x"/>');
});

test('egress IP: first service that answers with an IPv4 wins; failures fall through', async () => {
  const asked: string[] = [];
  const fake = (answers: Record<string, string | Error>) => async (url: string) => {
    asked.push(url);
    const answer = answers[url];
    if (answer instanceof Error) throw answer;
    return new Response(answer ?? '', { status: answer ? 200 : 500 });
  };
  const ip = await fetchEgressIp(fake({ 'https://a.example': new Error('timeout'), 'https://b.example': 'not an ip', 'https://c.example': '当前 IP：172.233.129.94  来自于：中国' }), ['https://a.example', 'https://b.example', 'https://c.example']);
  assert.equal(ip, '172.233.129.94');
  assert.deepEqual(asked, ['https://a.example', 'https://b.example', 'https://c.example']);
  await assert.rejects(fetchEgressIp(fake({}), ['https://x.example']), /查不到出口 IP（试过 x\.example）/);
});

test('the IP WeChat rejected is pulled out of the 40164 explanation', async () => {
  const { ipFromError } = await import('../src/features/publish/wechatConsole');
  assert.equal(ipFromError(explain(40164, 'invalid ip 1.2.3.4 ipv6 ::ffff:1.2.3.4, not in whitelist')), '1.2.3.4');
  assert.equal(ipFromError('AppSecret 不对'), null);
});

test('草稿箱：列表不带正文、封面换 https；单篇按 media_id 取回正文', async () => {
  const { client, calls } = fakeWechat([
    token('T1'),
    () => ({
      total_count: 23,
      item_count: 1,
      item: [{ media_id: 'M1', update_time: 1765000000, content: { news_item: [
        { title: '第一篇', author: '萝卜', digest: '摘要', thumb_url: 'http://mmbiz.qpic.cn/cover', url: '' },
        { title: '第二篇', thumb_url: '' },
      ] } }],
    }),
    () => ({ news_item: [{ title: '第一篇', content: '<p>正文</p>', thumb_url: 'http://mmbiz.qpic.cn/cover' }] }),
  ]);
  const page = await client.listDrafts(credentials, 20, 50);
  assert.equal(page.total, 23);
  assert.equal(page.items[0].mediaId, 'M1');
  assert.equal(page.items[0].updateTime, 1765000000);
  assert.equal(page.items[0].articles.length, 2);
  assert.equal(page.items[0].articles[0].thumbUrl, 'https://mmbiz.qpic.cn/cover');
  assert.match(calls[1].url, /\/cgi-bin\/draft\/batchget\?access_token=T1$/);
  assert.deepEqual(JSON.parse(String(calls[1].init.body)), { offset: 20, count: 20, no_content: 1 }, '一页最多 20，不要正文');

  const articles = await client.getDraft(credentials, 'M1');
  assert.equal(articles[0].content, '<p>正文</p>');
  assert.match(calls[2].url, /\/cgi-bin\/draft\/get\?access_token=T1$/);
  assert.deepEqual(JSON.parse(String(calls[2].init.body)), { media_id: 'M1' });
});

test('覆盖前看一眼目标草稿：标题、公众号里最后修改时间；不在了就说不在', async () => {
  const { client } = fakeWechat([
    token('T1'),
    () => ({ news_item: [{ title: '原来那篇', content: '<p>x</p>' }] }),
    () => ({ total_count: 2, item: [{ media_id: 'OTHER', update_time: 1, content: { news_item: [] } }, { media_id: 'M1', update_time: 1765000000, content: { news_item: [] } }] }),
  ]);
  assert.deepEqual(await client.draftInfo(credentials, 'M1'), { exists: true, title: '原来那篇', updateTime: 1765000000 });

  const gone = fakeWechat([token('T1'), () => ({ errcode: 40007, errmsg: 'invalid media_id' })]);
  assert.deepEqual(await gone.client.draftInfo(credentials, 'M9'), { exists: false, title: '', updateTime: null });

  const { editedInWechat } = await import('../src/services/wechatDraft');
  const pushedAt = 1765000000 * 1000;
  assert.equal(editedInWechat({ updateTime: 1765000010 }, pushedAt), false, '萝卜自己推送的那几秒不算');
  assert.equal(editedInWechat({ updateTime: 1765000000 + 3600 }, pushedAt), true, '一小时后后台又改过');
  assert.equal(editedInWechat({ updateTime: null }, pushedAt), false);
  assert.equal(editedInWechat({ updateTime: 1765009999 }, undefined), false);
});

test('复制文章：作者、封面这些带过去，上次推送的草稿不带（免得副本覆盖原文的草稿）', async () => {
  const { metaForCopy } = await import('../src/features/library/libraryModel');
  const copy = metaForCopy({ author: '萝卜', cover: 'https://c/x.png', coverMediaId: 'C1', draftMediaId: 'D1', draftAppId: 'wx1', draftPushedAt: 5 });
  assert.deepEqual(copy, { author: '萝卜', cover: 'https://c/x.png', coverMediaId: 'C1' });
});
