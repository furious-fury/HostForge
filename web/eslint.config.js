import js from "@eslint/js"
import globals from "globals"
import reactHooks from "eslint-plugin-react-hooks"
import reactRefresh from "eslint-plugin-react-refresh"
import tseslint from "typescript-eslint"

// Screens from before docs/design-system.md. A file leaves this list when its
// screen is rebuilt. Do not add a file.
const oldScreens = [
  "src/app-error-boundary.tsx",
  "src/application-activity.tsx",
  "src/applications-app.tsx",
  "src/auth-screens.tsx",
  "src/command-search.tsx",
  "src/create-application.tsx",
  "src/dashboard-screen.tsx",
  "src/database-external-access.tsx",
  "src/deployment-screens.tsx",
  "src/initial-database-credentials.tsx",
  "src/observability-screen.tsx",
  "src/operations-screens.tsx",
  "src/platform-screens.tsx",
  "src/protected-route.tsx",
  "src/services-router.tsx",
  "src/services-screens.tsx",
  "src/settings-screens.tsx",
]

const hues = "slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose"

const designRules = [
  [`-(?:${hues})-\\d{2,3}\\b`, "Use a colour token from src/index.css, not a Tailwind palette colour."],
  ["\\b(?:bg|text|border|ring|fill|stroke|outline)-(?:white|black)\\b", "Use a colour token from src/index.css, not white or black."],
  ["#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\\b|\\b(?:rgba?|hsla?|oklch|oklab)\\(", "Use a colour token from src/index.css, not a raw colour."],
  ["\\btext-(?:xs|sm|base|lg|\\d?xl)\\b|\\btext-\\[\\d", "Use text-small, text-body, text-heading, text-number or text-title."],
].flatMap(([pattern, message]) => [
  { selector: `Literal[value=/${pattern}/]`, message },
  { selector: `TemplateElement[value.raw=/${pattern}/]`, message },
])

export default tseslint.config(
  { ignores: ["dist"] },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ["**/*.{ts,tsx}"],
    languageOptions: {
      ecmaVersion: 2022,
      globals: globals.browser,
    },
    plugins: {
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "react-refresh/only-export-components": ["warn", { allowConstantExport: true }],
    },
  },
  {
    // One file decides the icon library and style. docs/design-system.md, section 5.
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/components/icons.tsx"],
    rules: {
      "no-restricted-imports": ["error", { paths: [{ name: "iconsax-reactjs", message: "Import icons from @/components/icons." }, { name: "@phosphor-icons/react", message: "Import icons from @/components/icons." }] }],
    },
  },
  {
    // docs/design-system.md, section 11.
    files: ["src/**/*.tsx"],
    ignores: ["**/*.test.tsx", ...oldScreens],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...designRules,
        { selector: "JSXOpeningElement[name.name='Button'] JSXAttribute[name.name='size'][value.value=/^(?:sm|lg)$/]", message: "New screens use the default button size." },
      ],
    },
  },
)
