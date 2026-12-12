/**
 * Magpie（github.com/yetone/magpie）：本机的 AI 网关，把 Claude、ChatGPT、Copilot、GLM、Kimi 等
 * 订阅和账号汇到 127.0.0.1:3425，一个额度用完自动换下一个。它说 OpenAI 兼容的接口，
 * 萝卜的 AI 功能把接口地址指过去就能用作者已经付费的那些套餐。
 *
 * - 本机请求的 Key 填什么都行，按它的示例填 magpie。
 * - 模型名是「服务商/模型」（deepseek/deepseek-v4-pro），路由组是 group/<名字>。
 * - /v1/models 列出可用模型。
 */
export const MAGPIE_BASE_URL = 'http://127.0.0.1:3425/v1';
export const MAGPIE_API_KEY = 'magpie';

export const isMagpieBase = (baseUrl: string) => /^https?:\/\/(127\.0\.0\.1|localhost):3425(\/v1)?\/?$/i.test(baseUrl.trim());

export interface MagpieModel {
  id: string;
  /** 路由组（group/…）：Magpie 自己按规则在多个模型 / 账号之间切换 */
  group: boolean;
}

/** /v1/models 的结果 → 模型列表：路由组排前面，其余按服务商、名字排序，去重 */
export function parseMagpieModels(body: unknown): MagpieModel[] {
  const data = (body as { data?: unknown })?.data ?? body;
  if (!Array.isArray(data)) return [];
  const ids = new Set<string>();
  for (const item of data) {
    const id = typeof item === 'string' ? item : (item as { id?: unknown })?.id;
    if (typeof id === 'string' && id.trim()) ids.add(id.trim());
  }
  return [...ids]
    .map((id) => ({ id, group: id.startsWith('group/') }))
    .sort((a, b) => Number(b.group) - Number(a.group) || a.id.localeCompare(b.id));
}

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

/** 连 Magpie、读模型列表。连不上时给一句能照着做的话 */
export async function fetchMagpieModels(fetcher: FetchLike = fetch, timeoutMs = 4000): Promise<MagpieModel[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let response: Response;
  try {
    response = await fetcher(`${MAGPIE_BASE_URL}/models`, { headers: { Authorization: `Bearer ${MAGPIE_API_KEY}` }, signal: controller.signal });
  } catch {
    throw new Error('没连上 Magpie：请先打开 Magpie 应用，确认网关在 127.0.0.1:3425 运行。');
  } finally {
    clearTimeout(timer);
  }
  if (!response.ok) throw new Error(`Magpie 网关返回了 HTTP ${response.status}，在 Magpie 里检查一下网关设置。`);
  let body: unknown;
  try { body = await response.json(); } catch { throw new Error('Magpie 返回的模型列表看不懂，确认 3425 端口上跑的是 Magpie。'); }
  const models = parseMagpieModels(body);
  if (!models.length) throw new Error('Magpie 里还没有可用的模型：先在 Magpie 里登录或添加一个服务商账号。');
  return models;
}
