import type { Config } from "tailwindcss";
import plugin from "tailwindcss/plugin";

const config: Config = {
  darkMode: ["class"],
  content: ["./src/app/**/*.{ts,tsx}", "./src/components/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        bg: "var(--bg)",
        surface: "var(--surface)",
        "surface-2": "var(--surface-2)",
        "surface-3": "var(--surface-3)",
        ink: { DEFAULT: "var(--ink)", 2: "var(--ink-2)", 3: "var(--ink-3)" },
        line: { DEFAULT: "var(--line)", strong: "var(--line-strong)" },
        brand: { DEFAULT: "var(--brand)", ink: "var(--brand-ink)", soft: "var(--brand-soft)" },
        "risk-none": { DEFAULT: "var(--none)", bg: "var(--none-bg)" },
        "risk-low": { DEFAULT: "var(--low)", bg: "var(--low-bg)" },
        "risk-med": { DEFAULT: "var(--med)", bg: "var(--med-bg)" },
        "risk-high": { DEFAULT: "var(--high)", bg: "var(--high-bg)" },
        warn: { DEFAULT: "var(--warn)", bg: "var(--warn-bg)" },
      },
      fontFamily: {
        sans: ["var(--font-sans)", "system-ui", "sans-serif"],
        mono: ["var(--font-mono)", "ui-monospace", "monospace"],
      },
      boxShadow: {
        soft: "var(--shadow)",
        card: "var(--shadow-card)",
      },
    },
  },
  plugins: [
    // Entry lists sit in columns of very different widths, so they pick their layout by their own width, not the screen's.
    plugin(({ addVariant }) => addVariant("wide", "@container (min-width: 890px)")),
  ],
};

export default config;
