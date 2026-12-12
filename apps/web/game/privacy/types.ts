/** Bentuk jawaban `GET /api/privacy` (sumber teks: packages/core/src/privacy.ts). */
export interface PrivacyListDto {
  title: string;
  items: string[];
}

export interface PrivacyNoticeDto {
  title: string;
  intro: string;
  stays: PrivacyListDto;
  sent: PrivacyListDto;
  others: PrivacyListDto;
  control: PrivacyListDto;
  limits: PrivacyListDto;
}

export interface PrivacyStatusDto {
  notice: PrivacyNoticeDto;
  acknowledgedAt: string | null;
  commandPersonas: string[];
}
