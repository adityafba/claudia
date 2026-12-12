import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import NotFound from "./not-found";

describe("halaman tidak ditemukan", () => {
  it("berbahasa Indonesia, punya tautan ke peta dan footer", () => {
    const html = renderToStaticMarkup(<NotFound />);
    expect(html).toContain("Halaman tidak ditemukan");
    expect(html).toContain('href="/peta"');
    expect(html).toContain("a.f.b.a");
    expect(html).not.toMatch(/could not be found/i);
  });
});
