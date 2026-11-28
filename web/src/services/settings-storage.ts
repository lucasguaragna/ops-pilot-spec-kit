import { parseSettings, type Settings } from "../model/settings.ts";

export const SETTINGS_KEY = "opspilot.settings.v1";

/** The part of the Web Storage API this service needs; tests pass a fake. */
export type KeyValueStorage = Pick<Storage, "getItem" | "setItem">;

/** Reads the settings; a storage that throws (private mode, blocked site data) gives the default. */
export function loadSettings(storage: KeyValueStorage | undefined, fallbackUrl: string): Settings {
  try {
    return parseSettings(storage?.getItem(SETTINGS_KEY) ?? null, fallbackUrl);
  } catch {
    return { apiUrl: fallbackUrl };
  }
}

/** Saves the settings; returns false when the storage refused, so the page can still use them. */
export function saveSettings(storage: KeyValueStorage | undefined, settings: Settings): boolean {
  try {
    if (!storage) return false;
    storage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    return true;
  } catch {
    return false;
  }
}
