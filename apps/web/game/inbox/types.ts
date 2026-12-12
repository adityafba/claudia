export interface InboxConversation {
  id: number;
  customer_mask: string;
  channel: string;
  status: string;
  updated_at: string;
}
export interface InboxData {
  connections: { id: string; channel: string; enabled: number }[];
  conversations: InboxConversation[];
}
export interface InboxDetail {
  conversation: InboxConversation;
  messages: { id: number; direction: string; text: string; created_at: string }[];
  drafts: {
    id: number;
    text: string;
    approval_id: number | null;
    status: string;
    approval_status: string | null;
    expires_at: string | null;
  }[];
}
export const inboxStatus: Record<string, string> = {
  draft: "Draf",
  pending: "Menunggu izin",
  approved: "Disetujui · menunggu kirim",
  rejected: "Ditolak",
  expired: "Izin kedaluwarsa",
  sent: "Terkirim",
  uncertain: "Hasil kirim perlu diperiksa",
  executed: "Terkirim",
};
