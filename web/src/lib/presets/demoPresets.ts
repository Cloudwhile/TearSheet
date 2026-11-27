import type { PaperStock, TearSheet } from '@/types/sheet';

export interface MessySample {
  id: string;
  title: string;
  badge: string;
  preferredStock: PaperStock;
  rawText: string;
}

export const MESSY_INPUT_SAMPLES: MessySample[] = [
  {
    id: 'dorm_hotpot',
    title: '302 宿舍周五火锅采买群聊',
    badge: '含手机号/寝室门牌',
    preferredStock: 'receipt',
    rawText: `@所有人 周五晚上7点半在宿舍：西区紫荆3栋302室煮牛油火锅！
大家顺路认领一下采买清单：
1. 肥牛卷2盒 + 虾滑1份（预算 ¥68）
2. 娃娃菜、金针菇、冻豆腐、宽粉
3. 冰镇酸梅汤4瓶 + 一次性碗筷1包
4. 骑手送达联系阿杰手机 13812345678，微信号：ajie_302room
备注：买完直接在这张纸上打勾盖「我来买」，别买重啦！`,
  },
  {
    id: 'course_defense',
    title: '软件工程课设终期联调分工',
    badge: '含学号/邮箱脱敏',
    preferredStock: 'grid',
    rawText: `软件工程终期联调冲刺分工
明天下午2点前必须合入主分支！
- 系统架构图与接口文档定稿（组长学号：2023010842）
- 端侧脱敏基准压测与集成回归验证
- 打印3份纸质实验报告装订带去机房
- 终版归档包抄送助教邮箱 ta_se2026@university.edu.cn
注意：机房联调提前检查局域网连通性！`,
  },
  {
    id: 'express_pickup',
    title: '驿站快递代取与身份核验便签',
    badge: '含身份证校验与取件码',
    preferredStock: 'lined',
    rawText: `麻烦顺路帮拿两个驿站快递
- 菜鸟驿站3号柜，取件码：8-3-4029（生鲜冰袋今晚9点前必拿）
- 顺丰网点大件需核验尾号，备用联系 13987654321，身份证核验 110105199901012310
- 顺淘宝普通订单号 202611270088991122 不用管（测试18位非身份证不误伤）`,
  },
  {
    id: 'private_vault',
    title: '机密牛皮纸 · 个人服务器备忘',
    badge: '代码层硬阻断外网',
    preferredStock: 'confidential_kraft',
    rawText: `个人自建节点维护备忘
- 周日凌晨2点更新 SSL 通配符证书
- 校内服务器门禁密码：774902，机柜钥匙在实验台第2抽屉
- 备份库巡检与离线冷备盘归档`,
  },
];

export function createInitialDemoSheets(): TearSheet[] {
  const now = Date.now();
  return [
    {
      id: 'sheet_demo_hotpot',
      seed: 20260302,
      title: '302 宿舍周五火锅采买单',
      subtitle: '周五晚上 7:30 · 买完点复选框或盖「我来买」防撞车',
      sheetKind: 'checklist',
      dueAt: now + 90 * 60_000,
      stock: 'lined',
      headerStamp: { label: '采购单', tone: 'marker' },
      stickers: [
        { id: 'st1', name: 'cart', anchor: 'top-right' },
        { id: 'st2', name: 'rice_bowl', anchor: 'bottom-right' },
      ],
      blocks: [
        {
          id: 'b_hp_1',
          type: 'todo',
          checked: true,
          checkedBy: { nickname: '蓝墨水·老王', inkColor: '#23408f', at: now - 180000 },
          spans: [
            { kind: 'text', text: '肥牛卷 2 盒 + 手打虾滑 1 份（预算 ' },
            { kind: 'circled', text: '¥68' },
            { kind: 'text', text: '）' },
          ],
          stamps: [
            {
              id: 'stm_1',
              label: '已买好',
              by: '老王',
              inkColor: '#2b6942',
              seedOffset: 17,
              at: now - 170000,
            },
          ],
        },
        {
          id: 'b_hp_2',
          type: 'todo',
          checked: false,
          dueAt: now + 35 * 60_000,
          spans: [
            { kind: 'text', text: '娃娃菜、金针菇、冻豆腐、火锅宽粉 ' },
            { kind: 'highlight', text: '今晚6点前', color: 'yellow' },
          ],
          stamps: [
            {
              id: 'stm_2',
              label: '我来买',
              by: '小陈',
              inkColor: '#c85530',
              seedOffset: 41,
              at: now - 90000,
            },
          ],
        },
        {
          id: 'b_hp_3',
          type: 'todo',
          checked: false,
          spans: [
            { kind: 'text', text: '冰镇酸梅汤 ' },
            { kind: 'highlight', text: '4瓶', color: 'green' },
            { kind: 'text', text: ' + 一次性碗筷与纸巾' },
          ],
          stamps: [],
        },
        {
          id: 'b_hp_4',
          type: 'callout',
          calloutTone: 'yellow',
          spans: [
            { kind: 'text', text: '外卖骑手送达宿舍：' },
            {
              kind: 'redacted',
              text: '西区紫荆3栋302室',
              masked: true,
              len: 10,
              piiType: 'address',
              tokenRef: '[ADDR_1]',
            },
            { kind: 'text', text: '，联系手机 ' },
            {
              kind: 'redacted',
              text: '13812345678',
              masked: true,
              len: 11,
              piiType: 'phone',
              tokenRef: '[PHONE_1]',
            },
          ],
          stamps: [],
        },
      ],
      pinnedToWidget: true,
      createdAt: now - 600000,
      updatedAt: now - 60000,
    },
    {
      id: 'sheet_demo_defense',
      seed: 20260618,
      title: '软工终期联调冲刺分工',
      subtitle: '明晚 20:00 工程楼 B204 联调 · 合入主分支前逐项打勾',
      stock: 'grid',
      headerStamp: { label: '分工', tone: 'blue' },
      stickers: [
        { id: 'st_d1', name: 'book', anchor: 'top-right' },
        { id: 'st_d2', name: 'bulb', anchor: 'bottom-right' },
      ],
      blocks: [
        {
          id: 'b_df_1',
          type: 'todo',
          checked: true,
          checkedBy: { nickname: '松针绿·阿杰', inkColor: '#3b7a4b', at: now - 120000 },
          spans: [
            { kind: 'text', text: '系统架构图与接口说明文档定稿（组长学号 ' },
            {
              kind: 'redacted',
              text: '2023010842',
              masked: true,
              len: 10,
              piiType: 'student_id',
              tokenRef: '[SID_1]',
            },
            { kind: 'text', text: '）' },
          ],
          stamps: [],
        },
        {
          id: 'b_df_2',
          type: 'todo',
          checked: false,
          spans: [
            { kind: 'text', text: '端侧脱敏基准压测与 ' },
            { kind: 'highlight', text: '全链路集成验证', color: 'blue' },
          ],
          stamps: [],
        },
        {
          id: 'b_df_3',
          type: 'todo',
          checked: false,
          spans: [{ kind: 'text', text: '打印 3 份纸质实验报告装订带去机房' }],
          stamps: [],
        },
      ],
      createdAt: now - 450000,
      updatedAt: now - 120000,
    },
    {
      id: 'sheet_demo_memo',
      seed: 20260815,
      title: '图书馆窗边 · 读书与灵感随笔',
      subtitle: '无待办清单的纯手写普通备忘录 · 划选任意文字可自由调色改字号',
      sheetKind: 'memo',
      stock: 'dot',
      headerStamp: { label: '通知', tone: 'blue' },
      stickers: [{ id: 'st_e1', name: 'coffee', anchor: 'top-right' }],
      blocks: [
        {
          id: 'b_mm_1',
          type: 'note',
          spans: [
            { kind: 'text', text: '把备忘录做回一张真正安静的纸：不需要死板的对话框，随手写下' },
            { kind: 'highlight', text: '灵感摘录与课堂笔记', color: 'yellow', bold: true },
            { kind: 'text', text: '，选中任意几个字就能直接改颜色、字号或加下划线。' },
          ],
        },
        {
          id: 'b_mm_2',
          type: 'note',
          spans: [
            { kind: 'text', text: '下周组会讨论重点：' },
            { kind: 'text', text: '端侧脱敏引擎零明文上云', bold: true, underline: true, textColor: '#2c4f9e' },
            { kind: 'text', text: '，以及从活页本左侧撕下分享的真实纸张触感。' },
          ],
        },
      ],
      createdAt: now - 380000,
      updatedAt: now - 95000,
    },
    {
      id: 'sheet_demo_private',
      seed: 20260999,
      title: '机密牛皮纸 · 实验室维护手记',
      subtitle: '私密活页锁已启用 · 任何云端请求均被代码层硬阻断',
      stock: 'confidential_kraft',
      headerStamp: { label: '机密', tone: 'red' },
      stickers: [
        { id: 'st_k1', name: 'lock_wax', anchor: 'top-right' },
        { id: 'st_k2', name: 'key', anchor: 'bottom-right' },
      ],
      blocks: [
        {
          id: 'b_pk_1',
          type: 'todo',
          checked: false,
          spans: [
            { kind: 'highlight', text: '周日凌晨2:00', color: 'orange' },
            { kind: 'text', text: ' 轮换内网通配符证书并验证冷备盘' },
          ],
          stamps: [],
        },
        {
          id: 'b_pk_2',
          type: 'note',
          spans: [
            { kind: 'text', text: '机柜门禁密码：' },
            {
              kind: 'redacted',
              text: '774902',
              masked: true,
              len: 6,
              piiType: 'pickup_code',
              tokenRef: '[PICKUP_1]',
            },
            { kind: 'text', text: '（仅机主本机轻点胶带可揭开）' },
          ],
          stamps: [],
        },
      ],
      createdAt: now - 300000,
      updatedAt: now - 300000,
    },
  ];
}
