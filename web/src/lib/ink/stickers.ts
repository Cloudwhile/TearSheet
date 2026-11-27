import type { StickerName } from '@/types/sheet';

export interface StickerDef {
  name: StickerName;
  label: string;
  /** Compact 24x24 monochrome stroke/fill paths rendered in currentColor */
  paths: string[];
}

export const STICKER_CATALOG: Record<StickerName, StickerDef> = {
  pin: {
    name: 'pin',
    label: '图钉',
    paths: ['M12 3a4 4 0 0 1 4 4c0 2-1.5 3.2-2 4.5L16 15H8l2-3.5C9.5 10.2 8 9 8 7a4 4 0 0 1 4-4Z', 'M12 15v6'],
  },
  star: {
    name: 'star',
    label: '手绘星标',
    paths: ['M12 2.5l2.8 5.8 6.4.9-4.6 4.5 1.1 6.3L12 17l-5.7 3 1.1-6.3-4.6-4.5 6.4-.9L12 2.5Z'],
  },
  coffee: {
    name: 'coffee',
    label: '热咖啡',
    paths: ['M5 9h11v6a5 5 0 0 1-5 5H10a5 5 0 0 1-5-5V9Z', 'M16 10h2a2.5 2.5 0 0 1 0 5h-2', 'M8 4c0 1.5 1.5 1.5 1.5 3', 'M12 3.5c0 1.5 1.5 1.5 1.5 3'],
  },
  cart: {
    name: 'cart',
    label: '宿舍采买',
    paths: ['M3 5h2.5l2.2 9.5h9.5l2-7H6.2', 'M9.5 19a1.5 1.5 0 1 0 0 .01', 'M16.5 19a1.5 1.5 0 1 0 0 .01'],
  },
  clock: {
    name: 'clock',
    label: '截止钟表',
    paths: ['M12 3a9 9 0 1 0 9 9 9 9 0 0 0-9-9Z', 'M12 7v5l3.5 2'],
  },
  book: {
    name: 'book',
    label: '课堂笔记',
    paths: ['M4 5.5A2.5 2.5 0 0 1 6.5 3H19v17H6.5A2.5 2.5 0 0 1 4 17.5v-12Z', 'M4 17.5A2.5 2.5 0 0 1 6.5 15H19', 'M8 7h7', 'M8 10.5h5'],
  },
  sparkle: {
    name: 'sparkle',
    label: '灵感闪光',
    paths: ['M12 3l2.1 6.1L20 11.2l-5.9 2.1L12 19.5l-2.1-6.2L4 11.2l5.9-2.1L12 3Z', 'M19 3v3', 'M17.5 4.5h3'],
  },
  check_seal: {
    name: 'check_seal',
    label: '核验花章',
    paths: ['M12 2.8l2.4 1.8 3-.3 1 2.8 2.6 1.5-.9 2.9.9 2.9-2.6 1.5-1 2.8-3-.3L12 20.2l-2.4-1.8-3 .3-1-2.8-2.6-1.5.9-2.9-.9-2.9 2.6-1.5 1-2.8 3 .3L12 2.8Z', 'M8.5 12.2l2.4 2.4 4.8-4.8'],
  },
  paperclip: {
    name: 'paperclip',
    label: '回形针',
    paths: ['M16.5 6.5l-7.8 7.8a3 3 0 1 0 4.2 4.2l8.2-8.2a5 5 0 0 0-7.1-7.1L5.8 11.4a7 7 0 0 0 9.9 9.9l6.3-6.3'],
  },
  bulb: {
    name: 'bulb',
    label: '点子灯泡',
    paths: ['M9 18h6', 'M10 21h4', 'M12 3a6 6 0 0 0-3.8 10.6c.7.6 1.2 1.4 1.3 2.4h5c.1-1 .6-1.8 1.3-2.4A6 6 0 0 0 12 3Z'],
  },
  megaphone: {
    name: 'megaphone',
    label: '群通知喇叭',
    paths: ['M3 11v3a1 1 0 0 0 1 1h2.5l4.5 4v-4l8 3V6l-8 3H4a1 1 0 0 0-1 2Z', 'M19.5 9.5a3.5 3.5 0 0 1 0 5'],
  },
  box_package: {
    name: 'box_package',
    label: '快递包裹',
    paths: ['M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3Z', 'M12 12l8-4.5', 'M12 12v9', 'M12 12L4 7.5', 'M8 5.2l8 4.5'],
  },
  key: {
    name: 'key',
    label: '门禁钥匙',
    paths: ['M8.5 14a4.5 4.5 0 1 1 3.8-6.8L21 15.8V19h-3v-2h-2v-2h-2l-1.7-1.7A4.5 4.5 0 0 1 8.5 14Z'],
  },
  heart: {
    name: 'heart',
    label: '手绘爱心',
    paths: ['M12 20s-7-4.4-8.5-8.7A4.8 4.8 0 0 1 12 6.8a4.8 4.8 0 0 1 8.5 4.5C19 15.6 12 20 12 20Z'],
  },
  flag: {
    name: 'flag',
    label: '里程小旗',
    paths: ['M5 21V4', 'M5 4h13l-2.5 4L18 12H5'],
  },
  stubby_wave: {
    name: 'stubby_wave',
    label: '铅笔头 Stubby',
    paths: ['M9 4h6l1 3v9l-4 5-4-5V7l1-3Z', 'M9 7h6', 'M10.5 10.5h.01', 'M13.5 10.5h.01', 'M10.5 13c.8.8 2.2.8 3 0', 'M6 10l3 1.5', 'M18 9l-2 2.5'],
  },
  rice_bowl: {
    name: 'rice_bowl',
    label: '拼单聚餐',
    paths: ['M4 12h16a8 8 0 0 1-16 0Z', 'M9 20h6', 'M7 9c1-2 3-2 4 0s3 2 4 0', 'M14 4l5 5', 'M16 3l4 6'],
  },
  camera: {
    name: 'camera',
    label: '拍立得相机',
    paths: ['M4 8h3l1.8-2.5h6.4L17 8h3a1.5 1.5 0 0 1 1.5 1.5v8A1.5 1.5 0 0 1 20 19H4a1.5 1.5 0 0 1-1.5-1.5v-8A1.5 1.5 0 0 1 4 8Z', 'M12 10.5a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z'],
  },
  calendar: {
    name: 'calendar',
    label: '日程撕历',
    paths: ['M4 6h16v14H4V6Z', 'M4 10h16', 'M8 3.5v4', 'M16 3.5v4', 'M9 14h2', 'M13 14h2'],
  },
  tag: {
    name: 'tag',
    label: '价签分摊',
    paths: ['M11 3H4v7l9.5 9.5a2 2 0 0 0 2.8 0l4.2-4.2a2 2 0 0 0 0-2.8L11 3Z', 'M7.5 7.5h.02'],
  },
  scissors: {
    name: 'scissors',
    label: '裁纸剪刀',
    paths: ['M6.5 9.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z', 'M6.5 19.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z', 'M20 5L8.5 15.5', 'M8.5 8.5L20 19'],
  },
  lightning: {
    name: 'lightning',
    label: '加急闪电',
    paths: ['M13 2L4.5 13.5H12L11 22l8.5-11.5H12L13 2Z'],
  },
  umbrella: {
    name: 'umbrella',
    label: '带伞提醒',
    paths: ['M3 12a9 9 0 0 1 18 0H3Z', 'M12 12v6.5a2 2 0 0 1-4 0', 'M12 3v1'],
  },
  leaf: {
    name: 'leaf',
    label: '手账绿叶',
    paths: ['M19 4C11 4 5 9 5 17c0 1 .5 2 1 2 8 0 13-6 13-15Z', 'M5 19c4-5 8-8 13-11'],
  },
  coin: {
    name: 'coin',
    label: 'AA记账',
    paths: ['M12 3a9 9 0 1 0 9 9 9 9 0 0 0-9-9Z', 'M9.5 8.5L12 11.5l2.5-3', 'M9 12h6', 'M9 14.5h6', 'M12 11.5v5.5'],
  },
  headphones: {
    name: 'headphones',
    label: '语音速记',
    paths: ['M4 14v-2a8 8 0 0 1 16 0v2', 'M4 14h2.5v5H4.8A1.8 1.8 0 0 1 3 17.2V15a1 1 0 0 1 1-1Z', 'M20 14h-2.5v5h1.7a1.8 1.8 0 0 0 1.8-1.8V15a1 1 0 0 0-1-1Z'],
  },
  pencil: {
    name: 'pencil',
    label: '速写铅笔',
    paths: ['M16.5 3.5l4 4L8 20H4v-4L16.5 3.5Z', 'M14 6l4 4'],
  },
  paper_plane: {
    name: 'paper_plane',
    label: '一键传笺',
    paths: ['M21 3L3 10.5l7.2 2.8L21 3Z', 'M10.2 13.3L14 21l7-18', 'M10.2 13.3v5.2l2.3-2.6'],
  },
  bell: {
    name: 'bell',
    label: '响铃提醒',
    paths: ['M18 9A6 6 0 0 0 6 9c0 6-2.5 7.5-2.5 7.5h17S18 15 18 9Z', 'M10 19.5a2.2 2.2 0 0 0 4 0'],
  },
  lock_wax: {
    name: 'lock_wax',
    label: '机密火漆锁',
    paths: ['M7 11V8a5 5 0 0 1 10 0v3', 'M5.5 11h13v9.5h-13V11Z', 'M12 14.5v2.5'],
  },
  thumbtack: {
    name: 'thumbtack',
    label: '按钉固定',
    paths: ['M8 4h8l-1 5 2.5 2.5v1.5h-11v-1.5L9 9 8 4Z', 'M12 13v7'],
  },
  moon: {
    name: 'moon',
    label: '晚归门禁',
    paths: ['M19.5 14.5A7.5 7.5 0 0 1 9.5 4.5a7.5 7.5 0 1 0 10 10Z'],
  },
  sun: {
    name: 'sun',
    label: '早八元气',
    paths: ['M12 7.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9Z', 'M12 2.5v2.2', 'M12 19.3v2.2', 'M4.2 4.2l1.6 1.6', 'M18.2 18.2l1.6 1.6', 'M2.5 12h2.2', 'M19.3 12h2.2'],
  },
  chat_note: {
    name: 'chat_note',
    label: '群聊摘录',
    paths: ['M4 5h16v11H8.5L4 19.5V5Z', 'M8 9h8', 'M8 12.5h5'],
  },
  folder: {
    name: 'folder',
    label: '归档活页',
    paths: ['M3 6h6l2 2.5h10V19H3V6Z'],
  },
  trophy: {
    name: 'trophy',
    label: '里程碑达成',
    paths: ['M7 4h10v5a5 5 0 0 1-10 0V4Z', 'M7 6H4.5a2 2 0 0 0 0 4H7', 'M17 6h2.5a2 2 0 0 1 0 4H17', 'M12 14v4', 'M8.5 20h7'],
  },
};

export const STICKER_NAMES = Object.keys(STICKER_CATALOG) as StickerName[];
