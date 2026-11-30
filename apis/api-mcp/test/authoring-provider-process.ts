import { createAuthoringFeatures } from '../src/authoringFeatures'

const provider = createAuthoringFeatures('controlled-invalid-identity-test')
void provider.evaluate('synthetic-actor').then(async (features) => {
  await provider.close()
  process.send?.({ features })
})
