// @ts-check
import reactHooks from 'eslint-plugin-react-hooks';
import root from '../../../eslint.config.js';
import majarra from './eslint/i18n-plugin.js';

export default [
  ...root,
  { ignores: ['playwright-report/**', 'test-results/**'] },
  {
    files: ['**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: reactHooks.configs.recommended.rules,
  },
  {
    // P0-F2: UI source gets its copy from src/i18n and uses logical sides only. Tests may use literals.
    // P1-F4a: and never renders a password field.
    files: ['src/**/*.tsx'],
    plugins: { majarra },
    rules: {
      'majarra/no-inline-strings': 'error',
      'majarra/no-physical-direction': 'error',
      'majarra/no-password-input': 'error',
    },
  },
];
