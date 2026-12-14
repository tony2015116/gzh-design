/** 微信公众平台官方开源的深色模式转换算法（github.com/wechatjs/mp-darkmode，MIT），自带的包没有类型 */
declare module 'mp-darkmode' {
  export interface DarkmodeOptions {
    mode?: 'dark' | 'light';
    error?: (error: Error) => void;
    needJudgeFirstPage?: boolean;
    delayBgJudge?: boolean;
    cssSelectorsPrefix?: string;
    defaultLightTextColor?: string;
    defaultLightBgColor?: string;
    defaultDarkTextColor?: string;
    defaultDarkBgColor?: string;
    whitelist?: { tagName?: string[]; attribute?: string[] };
  }
  const Darkmode: {
    run(nodes: ArrayLike<Element>, options?: DarkmodeOptions): void;
    init(options?: DarkmodeOptions): void;
  };
  export default Darkmode;
}
