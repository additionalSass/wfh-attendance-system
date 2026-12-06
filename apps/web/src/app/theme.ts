import type { ThemeConfig } from "antd";
export const colors = {
  brand: "#009DE0",
  highlight: "#007CC0",
  primary: "#006DA8",
  deepGray: "#363E43",
  text: "#24333E",
  muted: "#556775",
  border: "#D8E1E8",
  background: "#F3F6F8",
  shell: "#243746",
  surface: "#FFFFFF",
  success: "#237447",
  warning: "#855700",
  error: "#B52C35",
};
export const theme: ThemeConfig = {
  token: {
    colorPrimary: colors.primary,
    colorInfo: colors.primary,
    colorSuccess: colors.success,
    colorWarning: colors.warning,
    colorError: colors.error,
    colorText: colors.text,
    colorTextSecondary: colors.muted,
    colorBorder: colors.border,
    colorBgLayout: colors.background,
    borderRadius: 4,
    fontFamily: "'Segoe UI', Arial, sans-serif",
    fontSize: 14,
    controlHeight: 38,
  },
  components: {
    Descriptions: { labelColor: colors.muted },
    Table: { cellPaddingBlockSM: 12, headerBg: "#F5F8FA" },
    Layout: {
      headerBg: "#243746",
      siderBg: "#FFFFFF",
      bodyBg: colors.background,
    },
    Menu: { itemBorderRadius: 3 },
  },
};

export function applyThemeTokens() {
  for (const [key, value] of Object.entries(colors)) {
    const name = key.replace(/[A-Z]/g, (letter) => "-" + letter.toLowerCase());
    document.documentElement.style.setProperty("--" + name, value);
  }
}
