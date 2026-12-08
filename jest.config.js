module.exports = {
  projects: [
    {
      displayName: 'app',
      preset: 'jest-expo',
      setupFiles: ['<rootDir>/jest.setup.ts'],
      testMatch: ['<rootDir>/app/**/*.test.{ts,tsx}', '<rootDir>/src/**/*.test.{ts,tsx}'],
      transformIgnorePatterns: [
        'node_modules/(?!\\.pnpm/)(?!((jest-)?react-native|@react-native(-community)?|expo(nent)?|@expo(nent)?/.*|@expo-google-fonts/.*|react-navigation|@react-navigation/.*|@unimodules/.*|unimodules|sentry-expo|native-base|react-native-svg|standard-navigation))',
      ],
      moduleNameMapper: {
        '^@/(.*)$': '<rootDir>/src/$1',
      },
    },
    {
      displayName: 'scripts',
      testEnvironment: 'node',
      testMatch: ['<rootDir>/scripts/**/*.test.ts'],
      transform: {
        '^.+\\.tsx?$': ['ts-jest', { tsconfig: { module: 'commonjs', types: ['jest', 'node'] } }],
      },
    },
    {
      displayName: 'perf',
      testEnvironment: 'node',
      testMatch: ['<rootDir>/tests/perf/**/*.test.ts'],
      setupFiles: ['<rootDir>/jest.setup.ts'],
      transform: {
        '^.+\\.tsx?$': ['ts-jest', { tsconfig: { module: 'commonjs', jsx: 'react-jsx', types: ['jest', 'node'] } }],
      },
      moduleNameMapper: {
        '^@/(.*)$': '<rootDir>/src/$1',
      },
    },
    {
      displayName: 'eslint-rules',
      testEnvironment: 'node',
      testMatch: ['<rootDir>/eslint-rules/__tests__/**/*.test.js'],
    },
    {
      displayName: 'security',
      testEnvironment: 'node',
      testMatch: ['<rootDir>/tests/security/**/*.test.ts'],
      transform: {
        '^.+\\.tsx?$': ['ts-jest', { tsconfig: { module: 'commonjs', types: ['jest', 'node'] } }],
      },
    },
    {
      displayName: 'web',
      preset: 'jest-expo/web',
      roots: ['<rootDir>/tests/web'],
      testMatch: ['<rootDir>/tests/web/**/*.test.{ts,tsx}'],
      transformIgnorePatterns: [
        'node_modules/(?!\\.pnpm/)(?!((jest-)?react-native|@react-native(-community)?|expo(nent)?|@expo(nent)?/.*|@expo-google-fonts/.*|react-navigation|@react-navigation/.*|@unimodules/.*|unimodules|sentry-expo|native-base|react-native-svg|standard-navigation))',
      ],
      moduleNameMapper: {
        '^@/(.*)$': '<rootDir>/src/$1',
      },
    },
    {
      displayName: 'marketing',
      testEnvironment: 'node',
      testMatch: ['<rootDir>/marketing/src/**/*.test.{ts,tsx}'],
      transform: {
        '^.+\\.tsx?$': [
          'ts-jest',
          {
            tsconfig: {
              module: 'commonjs',
              jsx: 'react-jsx',
              esModuleInterop: true,
              moduleResolution: 'node',
              baseUrl: './marketing',
              paths: { '@/*': ['./src/*'] },
              types: ['jest', 'node'],
              // Inline config (no file location for relative paths), so keep
              // baseUrl/node resolution for TypeScript 6 test type-checking.
              ignoreDeprecations: '6.0',
            },
          },
        ],
      },
      moduleNameMapper: {
        '^@/(.*)$': '<rootDir>/marketing/src/$1',
      },
    },
  ],
};
