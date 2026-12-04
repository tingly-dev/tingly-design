import type en from '../en/prototype';
import type { Locale } from '../../types';

/** 原型连线：放映时点击元素跳到另一页或一个网址（.design/prototype-links.md）。 */
export default {
  linkTo: '链接到',
  target: '目标',
  none: '无',
  external: '外部链接…',
  url: '网址',
  urlLabel: '链接地址',
  clear: '移除链接',
  brokenOption: '断开的链接：{{target}}',
  broken: '这个目标已不存在：{{target}}。请换一个目标或移除链接。',
  hint: '放映时点击这里会跳转；点击其他空白处仍是翻页。',
  invalidScheme: '只允许打开 http、https 或 mailto 链接。',
  invalidMissing: '这个页面已不存在。',
  back: '返回',
} satisfies Locale<typeof en>;
