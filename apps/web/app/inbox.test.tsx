import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it, expect } from "vitest";
import { CustomerReplyPreview, parseCustomerReplyPreview } from "../game/decision/CustomerReplyPreview";
import { InboxScreen } from "../game/inbox/InboxScreen";
import { OrdersImport } from "../game/archive/OrdersImport";
import { InboxSection } from "../game/settings/InboxSection";
describe("kotak masuk Rasi", () => {
  const preview = {
    tool: "customer_reply",
    draftId: 1,
    customer: "••••1234",
    customerMessage: '<script>alert("injeksi")</script>',
    text: "Harga akan dicek.",
  };
  it("kartu keputusan menampilkan pesan sebagai teks aman dan draf yang dapat diedit", () => {
    const html = renderToStaticMarkup(
      createElement(CustomerReplyPreview, {
        approvalId: 1,
        preview,
        pending: true,
        onSaved: async () => {},
        onDirty: () => {},
      }),
    );
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("<script>");
    expect(html).toContain("Harga akan dicek.");
    expect(html).toContain("Simpan draf");
    expect(html).toContain("<textarea");
    const closed = renderToStaticMarkup(
      createElement(CustomerReplyPreview, {
        approvalId: 1,
        preview,
        pending: false,
        onSaved: async () => {},
        onDirty: () => {},
      }),
    );
    expect(closed).not.toContain("<textarea");
  });
  it("preview rusak gagal tertutup", () => {
    expect(parseCustomerReplyPreview("invalid")).toBe(null);
    expect(parseCustomerReplyPreview('{"tool":"other"}')).toBe(null);
    expect(parseCustomerReplyPreview(JSON.stringify(preview))).toMatchObject({ draftId: 1 });
  });
  it("kosong memiliki jalur pengaturan, impor menjelaskan harga satuan dan status", () => {
    const html = renderToStaticMarkup(createElement(InboxScreen));
    expect(html).toContain("Kotak masuk pelanggan");
    expect(html).toContain("Belum ada pertanyaan pelanggan");
    expect(html).toContain("Atur sambungan");
    const orders = renderToStaticMarkup(createElement(OrdersImport, { persona: "toko" }));
    for (const text of ["Impor pesanan", "Shopee", "Tokopedia", "TikTok Shop", "Lazada", "harga satuan", "10 MB"])
      expect(orders).toContain(text);
    const setup = renderToStaticMarkup(createElement(InboxSection));
    expect(setup).toContain("Siapkan nomor bisnis");
    expect(setup).toContain("Simpan kunci");
    expect(setup).toContain("Terima pesan");
  });
});
