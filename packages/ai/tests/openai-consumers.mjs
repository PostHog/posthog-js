import { runConsumerMatrix } from './consumer-matrix.mjs'

runConsumerMatrix({
  name: 'openai',
  packageName: 'openai',
  // The lowest supported openai 6, the first openai 7, and the newest openai 7 outside the release-age window.
  versions: ['6.48.0', '7.0.0', '7.74.0'],
})
