import type en from '../en/mdfile';
import type { Locale } from '../../types';

/** 单独打开、不在任何项目里的 Markdown 文件（.design/standalone-markdown.md）。 */
export default {
  title: 'Markdown 文件',
  home: '首页',
  pickType: 'Markdown',
  status: {
    loading: '正在打开…',
    saved: '已保存',
    opened: '已打开',
    dirty: '有未保存的修改',
    saving: '正在保存…',
    error: '没有保存',
    conflict: '磁盘上已被改动',
    readOnly: '只读',
  },
  edit: '编辑',
  view: '只看',
  save: '保存',
  saveCopy: '另存一份',
  notWritable: '这个文件在这里不能写入，所以以只读方式打开。',
  downloadNote: '这个浏览器不能原地保存文件：“另存一份”会下载改好的文件。',
  handleNote: '从浏览器打开：相对文件写的图片不会显示，第一次保存前浏览器会询问。',
  saveFailed: '你的修改还在这里，但没有保存：{{reason}}',
  conflict: '你有未保存的修改时，文件在磁盘上被改动了。',
  takeTheirs: '用磁盘上的文件',
  keepMine: '保留我的修改（覆盖）',
  reloaded: '{{name}} 在磁盘上被改动，已重新载入。',
  permission: '浏览器没有允许保存到这个文件。',
} satisfies Locale<typeof en>;
