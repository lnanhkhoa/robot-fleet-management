import { defineConfig, globalIgnores } from 'eslint/config'
import nextVitals from 'eslint-config-next/core-web-vitals'
import nextTs from 'eslint-config-next/typescript'

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  // LogController is a vendor module the assignment forbids modifying (Q4).
  globalIgnores(['.next/**', 'out/**', 'build/**', 'next-env.d.ts', 'src/utils/LogController.tsx'])
])
