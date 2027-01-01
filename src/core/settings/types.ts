// 设置框架的类型定义（M0-3）
// 一处定义原则：设置项只在所属模块的 section 里声明；模块 id 由 core 统一换算成
// data.json 里的 `modules.<moduleId>.<key>`，模块自己不许直接读写 data.json。

/** 支持的控件类型。加新类型必须同时补 registry 的校验与 render 的分支。 */
export type SettingKind =
  | "toggle"
  | "text"
  | "textarea"
  | "number"
  | "slider"
  | "dropdown"
  | "multiselect"
  | "color"
  | "button";

export interface SettingOption {
  readonly value: string;
  readonly label: string;
}

interface SettingBase {
  /** 模块内唯一，落盘键名；只允许小写字母、数字、连字符 */
  readonly key: string;
  readonly label: string;
  /** 说明文案，一句话；不写"是否开启"这种废话 */
  readonly desc?: string;
  /** 所在二级组，仅用于渲染分组标题 */
  readonly group?: string;
}

export interface ToggleSetting extends SettingBase {
  readonly kind: "toggle";
  readonly default: boolean;
}

export interface TextSetting extends SettingBase {
  readonly kind: "text" | "textarea";
  readonly default: string;
  readonly placeholder?: string;
  /** 文本是库内文件夹路径：旁边给「选择文件夹」按钮，点开从库内文件夹里挑 */
  readonly browseFolder?: boolean;
}

export interface NumberSetting extends SettingBase {
  readonly kind: "number";
  readonly default: number;
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
}

export interface SliderSetting extends SettingBase {
  readonly kind: "slider";
  readonly default: number;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  /** 数值到展示文案的映射，例如字数区间 */
  readonly format?: (value: number) => string;
}

export interface DropdownSetting extends SettingBase {
  readonly kind: "dropdown";
  readonly default: string;
  readonly options: readonly SettingOption[];
}

/** 多选开关组：值数组，选项以药丸/勾选块呈现（替代长下拉或裸文本） */
export interface MultiSelectSetting extends SettingBase {
  readonly kind: "multiselect";
  readonly default: readonly string[];
  readonly options: readonly SettingOption[];
}

export interface ColorSetting extends SettingBase {
  readonly kind: "color";
  readonly default: string;
}

/** 纯动作按钮，不落盘 */
export interface ButtonSetting extends SettingBase {
  readonly kind: "button";
  readonly buttonText: string;
  readonly action: () => void | Promise<void>;
  readonly warning?: boolean;
}

export type SettingItem =
  | ToggleSetting
  | TextSetting
  | NumberSetting
  | SliderSetting
  | DropdownSetting
  | MultiSelectSetting
  | ColorSetting
  | ButtonSetting;

/** 一个模块贡献的设置区。core 按 order 排序后渲染成左侧导航的一项。 */
export interface SettingsSection {
  /** 与模块 id 对齐：changelog / outline / knowledge / core */
  readonly id: string;
  readonly title: string;
  readonly desc?: string;
  readonly order?: number;
  readonly items: readonly SettingItem[];
}

/** 校验结果，供单测与开发期自检共用 */
export interface ValidationIssue {
  readonly scope: string;
  readonly message: string;
}

export interface ValidationResult {
  readonly ok: boolean;
  readonly issues: readonly ValidationIssue[];
}
