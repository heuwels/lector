import { readdirSync, readFileSync } from 'node:fs';
import { defineConfig, globalIgnores } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTs from 'eslint-config-next/typescript';
import prettierConfig from 'eslint-config-prettier/flat';
import i18next from 'eslint-plugin-i18next';

// Files that still hold inline interface text. Each area has one list in
// src/i18n/pending/. Remove a file from its list when you convert the file.
const pendingDir = new URL('./src/i18n/pending/', import.meta.url);
const i18nPendingFiles = process.env.I18N_LINT_ALL
  ? []
  : readdirSync(pendingDir)
      .filter((name) => name.endsWith('.json'))
      .flatMap((name) => JSON.parse(readFileSync(new URL(name, pendingDir), 'utf8')))
      // A path such as `[id]` is a character class in a glob.
      .map((path) => path.replace(/[[\]]/g, '\\$&'));

const I18N_MESSAGE = 'Move this text to the message catalogue. Read docs/i18n.md';
const TEXT_PROPERTIES = '/^(label|title|body|description|placeholder|message|heading|hint)$/';
const HAS_LETTER = '/\\p{L}/u';
const stringValue = (parent) => [
  `${parent} > Literal[value=${HAS_LETTER}]`,
  `${parent} > TemplateLiteral > TemplateElement[value.raw=${HAS_LETTER}]`,
  `${parent} > :matches(ConditionalExpression, LogicalExpression) > Literal[value=${HAS_LETTER}]`,
  `${parent} > :matches(ConditionalExpression, LogicalExpression) > TemplateLiteral > TemplateElement[value.raw=${HAS_LETTER}]`,
];

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Disables stylistic rules that would fight Prettier — keep after the presets.
  prettierConfig,
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/**/*.test.{ts,tsx}', 'src/**/__tests__/**', 'src/i18n/**', ...i18nPendingFiles],
    plugins: { i18next },
    rules: {
      'i18next/no-literal-string': [
        'error',
        {
          mode: 'jsx-only',
          message: I18N_MESSAGE,
          'should-validate-template': true,
          'jsx-components': { exclude: ['Kbd'] },
          'jsx-attributes': {
            include: [
              'title',
              'placeholder',
              'alt',
              'label',
              'description',
              'heading',
              'hint',
              'body',
              'aria-label',
              'aria-description',
              'aria-placeholder',
              'aria-roledescription',
              'aria-valuetext',
            ],
          },
          callees: { exclude: ['t(?:[A-Z]\\w*)?', 't(?:[A-Z]\\w*)?\\.(rich|markup|raw|has)'] },
        },
      ],
      'no-restricted-syntax': [
        'error',
        ...[
          ...stringValue('CallExpression[callee.name="toast"]'),
          ...stringValue('CallExpression[callee.object.name="toast"]'),
          ...stringValue('CallExpression[callee.name=/^(alert|confirm|prompt)$/]'),
          ...stringValue('CallExpression[callee.property.name=/^(alert|confirm|prompt)$/]'),
          ...stringValue('CallExpression[callee.name=/^set\\w*Error$/]'),
          ...stringValue(`Property[key.name=${TEXT_PROPERTIES}]`),
        ].map((selector) => ({ selector, message: I18N_MESSAGE })),
      ],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    '.next/**',
    'out/**',
    'build/**',
    'next-env.d.ts',
    // Nested git worktrees and ephemeral state — not first-party source.
    '.claude/**',
    'tmp/**',
    'playwright-report/**',
    'test-results/**',
    // Generated CDK synthesis output (gitignored); first-party CDK source in
    // deploy/cloud/cdk/{bin,lib} stays linted. Keep aligned with .gitignore.
    'deploy/cloud/cdk/cdk.out/**',
  ]),
]);

export default eslintConfig;
