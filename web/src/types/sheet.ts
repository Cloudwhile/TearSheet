export type PaperStock =
  | 'lined'
  | 'grid'
  | 'dot'
  | 'receipt'
  | 'confidential_kraft';

export type SheetKind = 'checklist' | 'memo';

export type StampTone = 'red' | 'marker' | 'green' | 'blue';

export type HighlightColor = 'yellow' | 'green' | 'pink' | 'blue' | 'orange';

export type SpanFontSize = 'sm' | 'normal' | 'lg' | 'xl';

export type PIIType =
  | 'phone'
  | 'id_card'
  | 'email'
  | 'student_id'
  | 'wechat'
  | 'address'
  | 'pickup_code'
  | 'custom';

export type StickerName =
  | 'pin'
  | 'star'
  | 'coffee'
  | 'cart'
  | 'clock'
  | 'book'
  | 'sparkle'
  | 'check_seal'
  | 'paperclip'
  | 'bulb'
  | 'megaphone'
  | 'box_package'
  | 'key'
  | 'heart'
  | 'flag'
  | 'stubby_wave'
  | 'rice_bowl'
  | 'camera'
  | 'calendar'
  | 'tag'
  | 'scissors'
  | 'lightning'
  | 'umbrella'
  | 'leaf'
  | 'coin'
  | 'headphones'
  | 'pencil'
  | 'paper_plane'
  | 'bell'
  | 'lock_wax'
  | 'thumbtack'
  | 'moon'
  | 'sun'
  | 'chat_note'
  | 'folder'
  | 'trophy';

export type StickerAnchor =
  | 'top-right'
  | 'bottom-right'
  | 'bottom-left'
  | 'margin-mid';

export interface HeaderStamp {
  label: '紧急' | '采购单' | '分工' | '通知' | '待办' | '已核对' | '机密';
  tone: StampTone;
}

export interface StickerPlacement {
  id: string;
  name: StickerName;
  anchor: StickerAnchor;
}

export interface CheckedBy {
  nickname: string;
  inkColor: string;
  at: number;
}

export interface Span {
  kind: 'text' | 'highlight' | 'circled' | 'redacted';
  text?: string;
  color?: HighlightColor;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strikethrough?: boolean;
  textColor?: string;
  bgColor?: string;
  fontSize?: SpanFontSize;
  masked?: boolean;
  len?: number;
  piiType?: PIIType;
  tokenRef?: string;
}

export interface StampMark {
  id: string;
  label: string;
  by: string;
  byClientId?: string;
  inkColor: string;
  imageDataUrl?: string;
  seedOffset: number;
  at: number;
}

export interface ImageMask {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ImageBlock {
  localDataUrl?: string;
  remoteUrl?: string;
  width?: number;
  height?: number;
  caption?: string;
  filter?: 'normal' | 'paper_scan';
  washiColor?: 'amber' | 'sage' | 'rose' | 'sky' | 'kraft';
  masks?: ImageMask[];
}

export interface Block {
  id: string;
  type: 'todo' | 'note' | 'callout' | 'polaroid' | 'divider';
  checked?: boolean;
  checkedBy?: CheckedBy | null;
  dueAt?: number | null;
  calloutTone?: HighlightColor;
  spans?: Span[];
  stamps?: StampMark[];
  image?: ImageBlock;
}

export interface ShareMeta {
  shortId: string;
  shareUrl: string;
  ownerToken?: string;
  hasPassword?: boolean;
  expiresAt: number;
  allowGuestAppend: boolean;
  rev: number;
  publishedFingerprint?: string;
}

export interface TearSheet {
  id: string;
  seed: number;
  title: string;
  subtitle?: string;
  sheetKind?: SheetKind;
  dueAt?: number | null;
  stock: PaperStock;
  customBgColor?: string;
  customBgImage?: string;
  customBgVeil?: number;
  headerStamp: HeaderStamp | null;
  stickers?: StickerPlacement[];
  blocks: Block[];
  shareMeta?: ShareMeta | null;
  tornAt?: number | null;
  pinnedToWidget?: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface ReminderSettings {
  enabled: boolean;
  leadMinutes: number;
}

export interface ShareOp {
  opId: string;
  type: 'toggle_todo' | 'add_stamp' | 'remove_stamp' | 'append_todo';
  blockId?: string;
  checked?: boolean;
  stamp?: StampMark;
  stampId?: string;
  todoText?: string;
  actor: {
    clientId?: string;
    nickname: string;
    inkColor: string;
  };
}

export interface PenPresence {
  clientId: string;
  nickname: string;
  inkColor: string;
}

export interface WSOutboundEvent {
  type: 'snapshot' | 'sheet_patch' | 'presence' | 'sheet_revoked' | 'error' | 'pong';
  shortId?: string;
  rev?: number;
  allowGuestAppend?: boolean;
  expiresAt?: number;
  sheet?: TearSheet;
  op?: ShareOp;
  onlineCount?: number;
  pens?: PenPresence[];
  message?: string;
}

export interface AIConfig {
  mode: 'hybrid' | 'local_only' | 'client_direct';
  customBaseUrl: string;
  customApiKey: string;
  customModel: string;
}

export interface PrivacyAuditSnapshot {
  timestamp: number;
  rawExcerpt: string;
  scrubbedSentToAI: string;
  vaultEntries: Array<{ token: string; piiType: PIIType; maskedPreview: string; length: number }>;
  usedChannel: 'client_direct_llm' | 'offline_local_parser';
  strippedShareJsonPreview?: string;
}
