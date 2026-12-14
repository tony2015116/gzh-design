import {
  BookOpen, Briefcase, Camera, ChartBar, Coffee, FilePenLine, Flame, Feather, Gem, Globe, GraduationCap, Hash, Heading, Heart,
  Languages, Laugh, Leaf, Lightbulb, ListChecks, Megaphone, MessageSquareText, Mic, Music, Newspaper, PenLine, Puzzle, Quote, Rocket,
  Search, Shield, ShoppingBag, Smile, Sparkles, SpellCheck, Star, Target, TrendingUp, Type, Wand2, Zap, type LucideIcon,
} from 'lucide-react';

/** 自定义写作任务可选的图标：分组，带中文关键词方便搜索 */
export interface TaskIcon { id: string; icon: LucideIcon; words: string }

export const TASK_ICON_GROUPS: Array<{ name: string; icons: TaskIcon[] }> = [
  { name: '写作', icons: [
    { id: 'Sparkles', icon: Sparkles, words: '星光 闪 魔法 ai' },
    { id: 'PenLine', icon: PenLine, words: '笔 写 改写 润色' },
    { id: 'FilePenLine', icon: FilePenLine, words: '文档 文件 编辑' },
    { id: 'Type', icon: Type, words: '文字 字体 t' },
    { id: 'Quote', icon: Quote, words: '引号 引用 金句' },
    { id: 'Heading', icon: Heading, words: '标题 h' },
    { id: 'ListChecks', icon: ListChecks, words: '清单 列表 检查' },
    { id: 'Languages', icon: Languages, words: '翻译 语言 英文' },
    { id: 'SpellCheck', icon: SpellCheck, words: '校对 拼写 错别字' },
    { id: 'BookOpen', icon: BookOpen, words: '书 阅读 读书' },
  ] },
  { name: '风格与语气', icons: [
    { id: 'Smile', icon: Smile, words: '笑脸 轻松 开心' },
    { id: 'Heart', icon: Heart, words: '爱心 情感 温暖' },
    { id: 'Flame', icon: Flame, words: '火 爆款 热门 种草' },
    { id: 'Coffee', icon: Coffee, words: '咖啡 随笔 生活 慢' },
    { id: 'Music', icon: Music, words: '音乐 节奏 音符' },
    { id: 'Feather', icon: Feather, words: '羽毛 文艺 轻' },
    { id: 'Laugh', icon: Laugh, words: '大笑 幽默 搞笑' },
    { id: 'Megaphone', icon: Megaphone, words: '喇叭 宣传 营销' },
    { id: 'MessageSquareText', icon: MessageSquareText, words: '对话 评论 口语' },
    { id: 'Mic', icon: Mic, words: '麦克风 播客 口播 演讲' },
  ] },
  { name: '内容与渠道', icons: [
    { id: 'Lightbulb', icon: Lightbulb, words: '灯泡 点子 观点 创意' },
    { id: 'Target', icon: Target, words: '目标 定位 读者' },
    { id: 'TrendingUp', icon: TrendingUp, words: '趋势 增长 数据' },
    { id: 'ChartBar', icon: ChartBar, words: '图表 数据 统计' },
    { id: 'ShoppingBag', icon: ShoppingBag, words: '购物 电商 带货 种草' },
    { id: 'GraduationCap', icon: GraduationCap, words: '学士帽 教育 科普 知识' },
    { id: 'Briefcase', icon: Briefcase, words: '公文包 职场 商务' },
    { id: 'Newspaper', icon: Newspaper, words: '报纸 新闻 资讯' },
    { id: 'Camera', icon: Camera, words: '相机 摄影 图片 配图' },
    { id: 'Hash', icon: Hash, words: '话题 标签 井号' },
  ] },
  { name: '其他', icons: [
    { id: 'Star', icon: Star, words: '星星 收藏 重点' },
    { id: 'Zap', icon: Zap, words: '闪电 快 精简' },
    { id: 'Rocket', icon: Rocket, words: '火箭 起飞 发布' },
    { id: 'Gem', icon: Gem, words: '钻石 精品 高级' },
    { id: 'Leaf', icon: Leaf, words: '叶子 自然 清新' },
    { id: 'Globe', icon: Globe, words: '地球 全球 网络' },
    { id: 'Search', icon: Search, words: '搜索 查找 seo' },
    { id: 'Shield', icon: Shield, words: '盾牌 安全 审核 合规' },
    { id: 'Puzzle', icon: Puzzle, words: '拼图 插件 skill' },
    { id: 'Wand2', icon: Wand2, words: '魔杖 排版 一键' },
  ] },
];

const BY_ID = new Map(TASK_ICON_GROUPS.flatMap((group) => group.icons).map((item) => [item.id, item.icon]));

export function taskIcon(id: string): LucideIcon {
  return BY_ID.get(id) ?? Sparkles;
}
