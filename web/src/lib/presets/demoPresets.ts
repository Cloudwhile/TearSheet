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
    title: '宿舍周五火锅采买',
    badge: '采购清单',
    preferredStock: 'receipt',
    rawText: `@所有人 周五晚上7点半在宿舍：西区紫荆3栋302室煮牛油火锅！
大家顺路认领一下采买清单：
1. 肥牛卷2盒 + 虾滑1份（预算 ¥68）
2. 娃娃菜、金针菇、冻豆腐、宽粉
3. 冰镇酸梅汤4瓶 + 一次性碗筷1包
4. 骑手送达联系阿杰手机 13812345678，微信号：ajie_302room`,
  },
  {
    id: 'course_defense',
    title: '课设终期联调分工',
    badge: '项目分工',
    preferredStock: 'grid',
    rawText: `软件工程终期联调冲刺分工
明天下午2点前合入主分支：
- 系统架构图与接口文档定稿（组长学号：2023010842）
- 基准压测与集成回归验证
- 打印3份纸质实验报告带去机房
- 归档包抄送助教邮箱 ta_se2026@university.edu.cn`,
  },
  {
    id: 'express_pickup',
    title: '驿站快递代取便签',
    badge: '代取通知',
    preferredStock: 'lined',
    rawText: `麻烦顺路帮拿两个驿站快递
- 菜鸟驿站3号柜，取件码：8-3-4029（生鲜冰袋今晚9点前拿）
- 顺丰网点大件需核验尾号，备用联系 13987654321，身份证核验 110105199901012310
- 普通网购订单号 202611270088991122 已签收`,
  },
  {
    id: 'private_vault',
    title: '实验室服务器备忘',
    badge: '仅存本机',
    preferredStock: 'confidential_kraft',
    rawText: `节点维护备忘
- 周日凌晨2点更新 SSL 证书
- 实验楼机房门禁密码：774902，备用钥匙在第2抽屉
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
      subtitle: '周五晚 7:30 · 买好打勾或盖章认领',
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
            { kind: 'text', text: '食材送达地址：' },
            {
              kind: 'redacted',
              text: '西区紫荆3栋302室',
              masked: true,
              len: 10,
              piiType: 'address',
              tokenRef: '[ADDR_1]',
            },
            { kind: 'text', text: '，联系电话 ' },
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
      title: '软工终期联调分工',
      subtitle: '明晚 20:00 工程楼 B204 联调',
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
            { kind: 'text', text: '架构图与接口说明文档定稿（组长学号 ' },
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
            { kind: 'text', text: '基准压测与 ' },
            { kind: 'highlight', text: '全链路联调', color: 'blue' },
          ],
          stamps: [],
        },
        {
          id: 'b_df_3',
          type: 'todo',
          checked: false,
          spans: [{ kind: 'text', text: '打印 3 份纸质实验报告带去机房' }],
          stamps: [],
        },
      ],
      createdAt: now - 450000,
      updatedAt: now - 120000,
    },
    {
      id: 'sheet_demo_memo',
      seed: 20260815,
      title: '图书馆窗边 · 读书随笔',
      subtitle: '周三午后摘录与组会灵感',
      sheetKind: 'memo',
      stock: 'dot',
      headerStamp: { label: '通知', tone: 'blue' },
      stickers: [{ id: 'st_e1', name: 'coffee', anchor: 'top-right' }],
      blocks: [
        {
          id: 'b_mm_1',
          type: 'note',
          spans: [
            { kind: 'text', text: '好的工具应当像桌上一叠安静的便笺纸，随手记录' },
            { kind: 'highlight', text: '阅读摘抄与课堂笔记', color: 'yellow', bold: true },
            { kind: 'text', text: '，重点处用彩笔轻轻标出。' },
          ],
        },
        {
          id: 'b_mm_2',
          type: 'note',
          spans: [
            { kind: 'text', text: '下周分享主题：' },
            { kind: 'text', text: '本地优先与限时中继协作', bold: true, underline: true, textColor: '#2c4f9e' },
            { kind: 'text', text: '，需要同步给同伴时从顶端夹子处撕下即可。' },
          ],
        },
      ],
      createdAt: now - 380000,
      updatedAt: now - 95000,
    },
    {
      id: 'sheet_demo_private',
      seed: 20260999,
      title: '实验室维护手记',
      subtitle: '节点巡检与机柜备份记录',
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
            { kind: 'text', text: ' 轮换内网证书并核验冷备盘' },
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
          ],
          stamps: [],
        },
      ],
      createdAt: now - 300000,
      updatedAt: now - 300000,
    },
  ];
}
