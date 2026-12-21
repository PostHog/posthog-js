import { runConsumerMatrix } from './consumer-matrix.mjs'

runConsumerMatrix({
  name: 'gemini',
  packageName: '@google/genai',
  label: '@google/genai',
  versions: ['1.52.0', '2.18.0', '3.9.0'],
  extraDependencies: { '@modelcontextprotocol/sdk': '1.30.0' },
  // Keep separate modules so both fixtures exercise the same public imports.
  sources: (version) => (version === '1.52.0' ? ['models'] : ['models', 'interactions']),
})
