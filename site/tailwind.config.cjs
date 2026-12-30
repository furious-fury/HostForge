/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: ["selector", '[data-theme="dark"]'],
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        bg: "color-mix(in srgb, var(--bg) calc(<alpha-value> * 100%), transparent)",
        tray: "var(--tray)",
        card: "var(--card)",
        block: "var(--block)",
        text: "var(--text)",
        muted: "var(--muted)",
        line: "var(--line)",
        button: "var(--button)",
        "button-line": "var(--button-line)",
        good: "var(--good)",
        accent: "rgb(205 242 74 / <alpha-value>)",
        "accent-ink": "#171c05",
      },
      fontFamily: {
        sans: ['"Geist Variable"', "system-ui", "sans-serif"],
        mono: ['"Geist Mono Variable"', "ui-monospace", "monospace"],
      },
      borderRadius: {
        control: "10px",
      },
    },
  },
  plugins: [require("@tailwindcss/typography")],
};
