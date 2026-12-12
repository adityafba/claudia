import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { paths, writeFileAtomic } from "./paths.js";

/** Satu-satunya nama layanan Keychain milik Claudia (akun: channel.telegram.token, addon.<id>.<kunci>, hook.<persona>.<job>). */
export const KEYCHAIN_SERVICE = "dev.claudia";
const SERVICE = KEYCHAIN_SERVICE;

/**
 * Penyimpanan rahasia. Di macOS memakai Keychain (perintah `security`).
 * Di sistem lain (pengembangan/CI) memakai file 0600 sebagai cadangan, dengan peringatan.
 * Rahasia TIDAK PERNAH ditulis ke folder persona.
 */
export interface SecretStore {
  readonly kind: "keychain" | "file";
  get(key: string): string | undefined;
  set(key: string, value: string): void;
  delete(key: string): void;
}

class KeychainStore implements SecretStore {
  readonly kind = "keychain" as const;
  get(key: string): string | undefined {
    try {
      return execFileSync("security", ["find-generic-password", "-s", SERVICE, "-a", key, "-w"], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).replace(/\n$/, "");
    } catch {
      return undefined;
    }
  }
  set(key: string, value: string): void {
    execFileSync("security", ["add-generic-password", "-U", "-s", SERVICE, "-a", key, "-w", value], {
      stdio: "ignore",
    });
  }
  delete(key: string): void {
    try {
      execFileSync("security", ["delete-generic-password", "-s", SERVICE, "-a", key], { stdio: "ignore" });
    } catch (error) {
      if ((error as { status?: number }).status !== 44) throw new Error("Rahasia belum dapat dihapus dari Keychain Mac.");
    }
  }
}

class FileStore implements SecretStore {
  readonly kind = "file" as const;
  constructor(private file = paths().secretsFallback) {}
  private read(): Record<string, string> {
    if (!fs.existsSync(this.file)) return {};
    try {
      return JSON.parse(fs.readFileSync(this.file, "utf8"));
    } catch {
      return {};
    }
  }
  get(key: string) {
    return this.read()[key];
  }
  set(key: string, value: string) {
    const all = this.read();
    all[key] = value;
    writeFileAtomic(this.file, JSON.stringify(all, null, 2), 0o600);
  }
  delete(key: string) {
    const all = this.read();
    delete all[key];
    writeFileAtomic(this.file, JSON.stringify(all, null, 2), 0o600);
  }
}

let store: SecretStore | undefined;

export function secrets(): SecretStore {
  if (store) return store;
  const forceFile = process.env.CLAUDIA_SECRETS === "file";
  store = process.platform === "darwin" && !forceFile ? new KeychainStore() : new FileStore();
  return store;
}

export function setSecretStore(s: SecretStore): void {
  store = s;
}

export const secretKeys = {
  telegramBotToken: "channel.telegram.token",
  addon: (addonId: string, key: string) => `addon.${addonId}.${key}`,
};
