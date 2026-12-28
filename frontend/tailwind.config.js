/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  darkMode: "class",
  theme: {
    extend: {
      colors: {
        pf: {
          blue: "rgb(var(--pf-blue) / <alpha-value>)",
          "blue-hover": "rgb(var(--pf-blue-hover) / <alpha-value>)",
          "blue-light": "rgb(var(--pf-blue-light) / <alpha-value>)",
          masthead: "rgb(var(--pf-masthead) / <alpha-value>)",
          sidebar: "rgb(var(--pf-sidebar) / <alpha-value>)",
          "sidebar-hover": "rgb(var(--pf-sidebar-hover) / <alpha-value>)",
          surface: "rgb(var(--pf-surface) / <alpha-value>)",
          "surface-dark": "rgb(var(--pf-surface-dark) / <alpha-value>)",
          card: "rgb(var(--pf-card) / <alpha-value>)",
          "card-dark": "rgb(var(--pf-card-dark) / <alpha-value>)",
          border: "rgb(var(--pf-border) / <alpha-value>)",
          "border-dark": "rgb(var(--pf-border-dark) / <alpha-value>)",
          success: "rgb(var(--pf-success) / <alpha-value>)",
          warning: "rgb(var(--pf-warning) / <alpha-value>)",
          danger: "rgb(var(--pf-danger) / <alpha-value>)",
        },
      },
      fontFamily: {
        sans: ["Inter", "Red Hat Text", "system-ui", "-apple-system", "sans-serif"],
        mono: ["JetBrains Mono", "Red Hat Mono", "ui-monospace", "SFMono-Regular", "monospace"],
      },
    },
  },
  plugins: [],
};
