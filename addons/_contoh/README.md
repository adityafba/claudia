# Membuat add-on sendiri

Taruh folder add-on di `~/claudia/addons/<id>/` dengan file `addon.yaml`. Add-on langsung muncul di menu Add-on.

```yaml
id: nama-addon            # huruf kecil, angka, minus
name: Nama yang tampil
version: 0.1.0
category: konektor        # dikelompokkan di UI
description: Apa gunanya.
requires:                 # isian yang diminta saat diaktifkan
  - key: token
    label: Token API
    type: secret          # text | secret | select | url | cli-login
installs:
  mcp:                    # server MCP (opsional); {{key}} diganti nilai isian
    command: npx
    args: ["-y", "paket-mcp@1.2.3"]
    env: { TOKEN: "{{token}}" }
  skills: ["./skills/nama-skill"]   # folder berisi SKILL.md (opsional)
test: ["./test.sh"]       # exit 0 = koneksi berhasil; isian tersedia sebagai CLAUDIA_ADDON_<KEY>
```

Placeholder khusus: `{{node}}` (Node yang dipakai Claudia), `{{app_root}}`, `{{addon_dir}}`.
Rahasia (`type: secret`) disimpan di macOS Keychain dan hanya dimasukkan sebagai env saat run berjalan.
