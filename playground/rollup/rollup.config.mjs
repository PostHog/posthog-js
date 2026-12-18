import posthog from '@posthog/rollup-plugin'
import packageJson from './package.json' with { type: 'json' }

export default {
    input: './src/index.ts',
    output: [
        {
            format: 'es',
            dir: 'dist/esm',
        },
        {
            format: 'cjs',
            dir: 'dist/cjs',
        },
        {
            format: 'iife',
            file: 'dist/index.iife.js',
        },
    ],
    plugins: [
        posthog({
            personalApiKey: process.env.POSTHOG_PERSONAL_API_KEY,
            projectId: process.env.POSTHOG_PROJECT_ID,
            host: process.env.POSTHOG_API_HOST,
            cliBinaryPath: process.env.HOG_PATH,
            logLevel: 'info',
            sourcemaps: {
                enabled: true,
            },
        }),
    ],
}
