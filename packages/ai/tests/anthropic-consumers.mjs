import { runConsumerMatrix } from './consumer-matrix.mjs'

runConsumerMatrix({
  name: 'anthropic',
  packageName: '@anthropic-ai/sdk',
  // The lowest supported anthropic 0.x, a later 0.x, and the newest 1.x outside the release-age window.
  versions: ['0.112.3', '0.137.0', '1.20.0'],
})
