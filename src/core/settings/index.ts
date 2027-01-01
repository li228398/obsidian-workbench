// 设置框架出口（M0-3）
// 模块只 import 这一层：类型、注册表、store。render 由插件的设置页调用。

export type {
  SettingKind,
  SettingItem,
  SettingOption,
  SettingsSection,
  ValidationIssue,
  ValidationResult,
} from "./types.ts";
export { SettingsRegistry, validateSection, getByPath, setByPath } from "./registry.ts";
export {
  SettingsStore,
  emptySettings,
  normalize,
  sanitizeSettingValue,
  validateSettingsBackup,
  SETTINGS_SCHEMA_VERSION,
  SETTINGS_BACKUP_FORMAT,
  SETTINGS_BACKUP_VERSION,
} from "./store.ts";
export type {
  SettingsData,
  LegacyMapping,
  SettingsBackup,
  SettingsBackupChange,
  SettingsBackupPreview,
} from "./store.ts";
export { renderSettings } from "./render.ts";
export type { RenderDeps } from "./render.ts";
