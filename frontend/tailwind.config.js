/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  darkMode: "class",
  theme: {
    extend: {
      colors: {
        pf: {
          blue: "#0066cc",
          "blue-hover": "#004080",
          "blue-light": "#2b9af3",
          masthead: "#151515",
          sidebar: "#212427",
          "sidebar-hover": "#2b2f33",
          surface: "#f0f0f0",
          "surface-dark": "#1b1d21",
          card: "#ffffff",
          "card-dark": "#23262b",
          border: "#d2d2d2",
          "border-dark": "#383d45",
          success: "#3e8635",
          warning: "#f0ab00",
          danger: "#c9190b",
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
