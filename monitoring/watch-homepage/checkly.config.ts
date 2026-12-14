import { defineConfig } from 'checkly'

export default defineConfig({
  logicalId: 'public-watch-homepage',
  projectName: 'Public Watch homepage',
  repoUrl: 'https://github.com/JesusFilm/core',
  checks: { checkMatch: 'homepage.stage.ts' }
})
