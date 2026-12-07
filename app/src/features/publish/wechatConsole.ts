/** 微信开发者平台：AppID、AppSecret、IP 白名单都在「我的业务 → 公众号」里 */
export const WECHAT_CONSOLE_URL = 'https://developers.weixin.qq.com/console/index?tab1=business&tab2=dev';

/** 从 40164 报错里取出公众号看到的 IP（比查询服务更准：就是公众号实际拒绝的那个） */
export function ipFromError(message: string): string | null {
  return /（((?:\d{1,3}\.){3}\d{1,3})）/.exec(message)?.[1] ?? null;
}
