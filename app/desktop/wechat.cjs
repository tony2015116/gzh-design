'use strict';
/**
 * 公众号草稿箱接口。不依赖 Electron：fetch / FormData / Blob 由调用方传入，方便测试。
 * 官方文档：getStableAccessToken、media/uploadimg、material/add_material、draft/add。
 */

const TOKEN_EXPIRED = new Set([40001, 40014, 42001]);

/** 常见错误码转成能照着做的中文说明 */
function explain(code, errmsg = '') {
  switch (code) {
    case 40164: {
      const ip = /invalid ip ([0-9a-f.:]+)/i.exec(errmsg)?.[1];
      return `这台电脑的出口 IP${ip ? `（${ip}）` : ''}不在公众号的 IP 白名单里。到微信开发者平台「我的业务 → 公众号」的「IP 白名单」里加上它，几分钟后再试。家用宽带的 IP 可能会变，变了要重新加。`;
    }
    case 40013: return 'AppID 不对，请到微信开发者平台「我的业务 → 公众号」复制 AppID。';
    case 40125: return 'AppSecret 不对。到微信开发者平台「我的业务 → 公众号」重置 AppSecret，再填进来。';
    case 40243: return 'AppSecret 被冻结了，到微信开发者平台「我的业务 → 公众号」解冻后再试。';
    case 48001: return '这个公众号没有草稿箱接口权限。个人主体或未认证的公众号可能已被收回接口权限，只能用「复制到公众号」。';
    case 45009: return '今天调用接口的次数用完了，明天再试。';
    case 45001: return '图片太大，公众号拒收（正文图片要小于 1MB）。';
    case 40005: case 40009: return '图片格式不支持，正文图片只能是 JPG 或 PNG。';
    case 41005: return '图片内容是空的，没有传上去。';
    case 40007: return '封面图无效，请重新选择封面。';
    case 45002: return '正文太长，公众号拒收（不能超过 2 万字、1MB）。';
    case 45003: return '标题太长，公众号最多 64 字。';
    case 45004: return '摘要太长，公众号最多 120 字。';
    case 45166: return '公众号认为正文内容不合法（45166），但没说是哪里。常见原因是手写的 HTML、页内锚点链接或特殊字符，可以先去掉手写 HTML 再推送。';
    case 45110: return '作者名太长，公众号最多 8 个字。';
    case -1: return '公众号服务器繁忙，稍后再试。';
    default: return `公众号接口返回错误 ${code}：${errmsg || '未知错误'}`;
  }
}

class WechatError extends Error {
  constructor(code, errmsg) {
    super(explain(code, errmsg));
    this.name = 'WechatError';
    this.code = code;
    this.errmsg = errmsg;
  }
}

function createWechatClient({ fetch, FormData, Blob, apiBase = 'https://api.weixin.qq.com', now = () => Date.now() }) {
  const tokens = new Map();

  async function readJson(response) {
    const text = await response.text();
    let body;
    try { body = JSON.parse(text); } catch { throw new Error(`公众号接口返回了无法识别的内容（HTTP ${response.status}）`); }
    if (body && typeof body.errcode === 'number' && body.errcode !== 0) throw new WechatError(body.errcode, body.errmsg);
    if (!response.ok) throw new Error(`公众号接口请求失败（HTTP ${response.status}）`);
    return body;
  }

  async function getToken(credentials, { forceRefresh = false } = {}) {
    if (!credentials?.appId || !credentials?.secret) throw new Error('还没有填写公众号的 AppID 和 AppSecret。');
    const cached = tokens.get(credentials.appId);
    if (!forceRefresh && cached && cached.secret === credentials.secret && cached.expiresAt > now()) return cached.token;
    const response = await fetch(`${apiBase}/cgi-bin/stable_token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ grant_type: 'client_credential', appid: credentials.appId, secret: credentials.secret, force_refresh: forceRefresh }),
    });
    const body = await readJson(response);
    if (!body.access_token) throw new Error('公众号没有返回 access_token。');
    // 提前 5 分钟过期，避免用到快失效的 token
    tokens.set(credentials.appId, { token: body.access_token, secret: credentials.secret, expiresAt: now() + Math.max(60, (body.expires_in || 7200) - 300) * 1000 });
    return body.access_token;
  }

  /** 调接口；token 失效时强制刷新再试一次 */
  async function call(credentials, path, makeInit) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const token = await getToken(credentials, { forceRefresh: attempt > 0 });
      const separator = path.includes('?') ? '&' : '?';
      try {
        return await readJson(await fetch(`${apiBase}${path}${separator}access_token=${encodeURIComponent(token)}`, makeInit()));
      } catch (error) {
        if (attempt === 0 && error instanceof WechatError && TOKEN_EXPIRED.has(error.code)) { tokens.delete(credentials.appId); continue; }
        throw error;
      }
    }
    throw new Error('公众号 access_token 刷新后仍然无效。');
  }

  function jsonInit(payload) {
    return { method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-8' }, body: JSON.stringify(payload) };
  }

  /** 草稿接口里一篇图文的字段 */
  function toArticle(article) {
    return {
      article_type: 'news',
      title: article.title,
      author: article.author || '',
      digest: article.digest || '',
      content: article.content,
      content_source_url: article.sourceUrl || '',
      thumb_media_id: article.thumbMediaId,
      need_open_comment: article.openComment ? 1 : 0,
      only_fans_can_comment: 0,
    };
  }

  function imageForm(file) {
    const form = new FormData();
    form.append('media', new Blob([file.bytes], { type: file.mime }), file.filename);
    return form;
  }

  return {
    getToken,
    /** 只换一次 token，用来检查 AppID、AppSecret 和 IP 白名单 */
    async testConnection(credentials) {
      await getToken(credentials, { forceRefresh: false });
      return true;
    },
    /** 正文图片：返回 mmbiz.qpic.cn 地址，不占素材库数量 */
    async uploadContentImage(credentials, file) {
      const body = await call(credentials, '/cgi-bin/media/uploadimg', () => ({ method: 'POST', body: imageForm(file) }));
      if (!body.url) throw new Error('图片上传后没有拿到地址。');
      return body.url.replace(/^http:\/\//, 'https://');
    },
    /** 封面：永久图片素材，返回 media_id */
    async uploadCover(credentials, file) {
      const body = await call(credentials, '/cgi-bin/material/add_material?type=image', () => ({ method: 'POST', body: imageForm(file) }));
      if (!body.media_id) throw new Error('封面上传后没有拿到 media_id。');
      return { mediaId: body.media_id, url: body.url || '' };
    },
    /** 新建草稿，返回草稿的 media_id */
    async addDraft(credentials, article) {
      const body = await call(credentials, '/cgi-bin/draft/add', () => jsonInit({ articles: [toArticle(article)] }));
      if (!body.media_id) throw new Error('草稿创建后没有拿到 media_id。');
      return body.media_id;
    },
    /** 覆盖已有草稿（只有一篇图文，index 固定 0） */
    async updateDraft(credentials, mediaId, article) {
      await call(credentials, '/cgi-bin/draft/update', () => jsonInit({ media_id: mediaId, index: 0, articles: toArticle(article) }));
      return mediaId;
    },
    /** 草稿是否还在（被人在后台删掉、或者已经发表，都会取不到） */
    async draftExists(credentials, mediaId) {
      try {
        await call(credentials, '/cgi-bin/draft/get', () => jsonInit({ media_id: mediaId }));
        return true;
      } catch (error) {
        if (error instanceof WechatError) return false;
        throw error;
      }
    },
    /**
     * 有上次的草稿就覆盖它，免得草稿箱里一篇文章堆好几份；
     * 那篇草稿已经不在了（删了或发表了）就新建一篇。返回 { mediaId, updated }。
     */
    async saveDraft(credentials, article, mediaId) {
      if (mediaId) {
        try {
          return { mediaId: await this.updateDraft(credentials, mediaId, article), updated: true };
        } catch (error) {
          if (!(error instanceof WechatError) || await this.draftExists(credentials, mediaId)) throw error;
        }
      }
      return { mediaId: await this.addDraft(credentials, article), updated: false };
    },
  };
}

/**
 * 这台电脑访问外网时的出口 IP，也就是公众号接口看到的 IP，要填进 IP 白名单。
 * 依次问几个查询服务，第一个答出 IPv4 的为准：国内服务排前面（海外服务在国内可能很慢），
 * 只认 IPv4（公众号白名单填的是 IPv4）。每个服务最多等 5 秒。
 * 走的是和公众号接口相同的网络（同一个 net.fetch、同样的系统代理），所以开着代理时查到的是代理的出口，
 * 这正是公众号看到的地址。
 */
const EGRESS_IP_SERVICES = ['https://4.ipw.cn', 'https://api.ipify.org', 'https://myip.ipip.net'];
const IPV4 = /\b((?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3})\b/;

async function fetchEgressIp(fetchImpl, services = EGRESS_IP_SERVICES, timeoutMs = 5000) {
  const failures = [];
  for (const service of services) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(service, { signal: controller.signal, headers: { Accept: 'text/plain' } });
      const ip = IPV4.exec(await response.text())?.[1];
      if (response.ok && ip) return ip;
      failures.push(new URL(service).hostname);
    } catch {
      failures.push(new URL(service).hostname);
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error(`查不到出口 IP（试过 ${failures.join('、')}），请检查网络。也可以直接点「保存并测试」，公众号的报错里会写出它看到的 IP。`);
}

module.exports = { createWechatClient, WechatError, explain, fetchEgressIp };
