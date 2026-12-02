import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';

// The app runs on the browser's own AudioContext (src/audio/audioContextBoot.ts, nativeAudio.ts).
// Tone.js was removed: a second audio library brings its own context and clock, and with them the
// cross-context "no audio" failures and the idle work the app no longer pays.
const noAudioLibraries = ['error', {
  paths: [{ name: 'tone', message: 'The app runs on the native AudioContext: use audioContextBoot.ts and nativeAudio.ts.' }],
  patterns: [{ group: ['tone/*'], message: 'The app runs on the native AudioContext: use audioContextBoot.ts and nativeAudio.ts.' }],
}];
const TS_FILES = ['**/*.{ts,tsx}'];

export default [
  {
    ignores: [
      'node_modules/**',
      'dist/**',
      'coverage/**',
      'build/**',
      '.vite/**',
      '*.min.js',
      'public/**',
      // Generated declaration bundle (scripts/faust-build.mjs --module-types).
      'src/modules/index.d.ts',
      'src/world/SceneOld.js',
      // Generated (scripts/vendor-stretch-engine.ts): the engine source as a string.
      'src/audio/playback/vendor/**',
    ],
  },
  {
    files: ['**/*.{js,mjs,cjs}'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: {
        ...globals.browser,
        ...globals.node,
        bootstrap: 'readonly',
        __ORBITERS_PERF__: 'readonly',
      },
    },
    rules: {
      ...js.configs.recommended.rules,
      'no-debugger': 'error',
      'no-restricted-imports': noAudioLibraries,
      'no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      'no-console': 'off',
      'prefer-const': 'warn',
      'no-empty': ['warn', { allowEmptyCatch: true }],
      'no-constant-binary-expression': 'warn',
      'no-prototype-builtins': 'warn',
      'no-useless-assignment': 'warn',
      'no-useless-catch': 'warn',
      'preserve-caught-error': 'warn',
    },
  },
  // TypeScript: the type-aware parser and its recommended rules, the same audio-library guard, and React's hook rules.
  ...tseslint.configs.recommended.map((config) => ({ ...config, files: TS_FILES })),
  {
    files: TS_FILES,
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'no-debugger': 'error',
      'no-restricted-imports': noAudioLibraries,
      '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
    },
  },
];
