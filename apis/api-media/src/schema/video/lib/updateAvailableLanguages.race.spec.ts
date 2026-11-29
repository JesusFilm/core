import { Prisma, PrismaClient } from '@core/prisma/media/client'
import { PrismaPg } from '@prisma/adapter-pg'

import { prismaMock } from '../../../../test/prismaMock'

import {
  addLanguageToVideo,
  removeLanguageFromVideoIfUnused,
  updateVideoAvailableLanguages
} from './updateAvailableLanguages'

// Interleaves addLanguageToVideo with a read-then-write of availableLanguages
// against a real Postgres, which the mocked unit spec cannot do. Opt-in: it is
// skipped unless API_MEDIA_RACE_TEST_DATABASE_URL points at a database carrying
// the media schema. It only creates and deletes rows under the `race-test-`
// ids below, but point it at a throwaway database, e.g.:
//
//   createdb api_media_lang_race
//   pnpm exec prisma migrate diff --config libs/prisma/media/prisma.config.ts \
//     --from-empty --to-schema libs/prisma/media/db/schema.prisma --script \
//     | psql -d api_media_lang_race
//   API_MEDIA_RACE_TEST_DATABASE_URL=postgresql://postgres:postgres@localhost:5432/api_media_lang_race \
//     pnpm exec vitest run --coverage=false src/schema/video/lib/updateAvailableLanguages.race.spec.ts
//
// Each test pauses the function under test right after it reads, and in that
// gap publishes a Variant and appends its language from another connection --
// the order the publish paths use. Without the row lock the append commits
// in the gap and the write that follows overwrites it; with the lock the
// append waits for the lock and lands on top of the write.

const databaseUrl = process.env['API_MEDIA_RACE_TEST_DATABASE_URL']

const VIDEO_ID = 'race-test-film'
const ENGLISH = '529'
const FRENCH = '496'
const SPANISH = '21028'

// The outer describe is there because jest/require-top-level-describe does not
// recognise describe.skipIf as one.
describe('availableLanguages read-then-write vs a concurrent addLanguageToVideo', () => {
  describe.skipIf(databaseUrl == null)(
    'against a real Postgres (API_MEDIA_RACE_TEST_DATABASE_URL)',
    () => {
      let db: PrismaClient

      beforeAll(() => {
        db = new PrismaClient({
          adapter: new PrismaPg({ connectionString: databaseUrl })
        })
      })

      afterAll(async () => {
        await db.video.deleteMany({ where: { id: VIDEO_ID } })
        await db.$disconnect()
      })

      beforeEach(async () => {
        // addLanguageToVideo runs on the global (mocked) prisma; route it to
        // the real database.
        prismaMock.$executeRaw.mockImplementation(
          (query: TemplateStringsArray | Prisma.Sql, ...values: unknown[]) =>
            db.$executeRaw(query, ...values)
        )

        await db.video.deleteMany({ where: { id: VIDEO_ID } })
        await db.video.create({
          data: {
            id: VIDEO_ID,
            label: 'featureFilm',
            primaryLanguageId: ENGLISH,
            availableLanguages: [ENGLISH, FRENCH]
          }
        })
        await db.videoEdition.create({
          data: { name: 'base', videoId: VIDEO_ID }
        })
        await db.videoVariant.createMany({
          data: [
            variant(ENGLISH, true),
            // The language being taken off in the removal test.
            variant(FRENCH, false),
            // Published, and its language appended, in the gap.
            variant(SPANISH, false)
          ]
        })
      })

      it('updateVideoAvailableLanguages in a caller transaction keeps a language appended after its read', async () => {
        const append = await runWithAppendAfterFirstRead(
          async (withAppendAfterRead) => {
            await db.$transaction(async (tx) => {
              await updateVideoAvailableLanguages(VIDEO_ID, {
                client: withAppendAfterRead(tx),
                skipAlgolia: true,
                skipCache: true
              })
            })
          }
        )

        expect(await availableLanguages()).toEqual([ENGLISH, SPANISH])
        expect(append.blockedOnLock).toBe(true)
      })

      it('updateVideoAvailableLanguages on its own transaction keeps a language appended after its read', async () => {
        const append = await runWithAppendAfterFirstRead(
          async (withAppendAfterRead) => {
            routeOwnTransactionsToDatabase(withAppendAfterRead)
            await updateVideoAvailableLanguages(VIDEO_ID, {
              skipAlgolia: true,
              skipCache: true
            })
          }
        )

        expect(await availableLanguages()).toEqual([ENGLISH, SPANISH])
        expect(append.blockedOnLock).toBe(true)
      })

      it('removeLanguageFromVideoIfUnused keeps a language appended after its read', async () => {
        const append = await runWithAppendAfterFirstRead(
          async (withAppendAfterRead) => {
            routeOwnTransactionsToDatabase(withAppendAfterRead)
            await removeLanguageFromVideoIfUnused(VIDEO_ID, FRENCH)
          }
        )

        expect(await availableLanguages()).toEqual([ENGLISH, SPANISH])
        expect(append.blockedOnLock).toBe(true)
      })

      // The module under test opens its own transactions on the global
      // (mocked) prisma; run them on the real database instead, handing the
      // callback the wrapped transaction client.
      function routeOwnTransactionsToDatabase(
        wrap: (tx: Prisma.TransactionClient) => Prisma.TransactionClient
      ): void {
        prismaMock.$transaction.mockImplementation(
          async (
            callback: (tx: Prisma.TransactionClient) => Promise<unknown>
          ) => await db.$transaction(async (tx) => await callback(wrap(tx)))
        )
      }

      // Runs `subject`, handing it `withAppendAfterRead`, which wraps a
      // transaction client so that right after its first video.findUnique the
      // Spanish Variant is published and addLanguageToVideo is started on
      // another connection. The subject resumes once the append has either
      // committed (no lock held: the race is open) or is seen waiting on a lock
      // (the race is closed); waiting for it to commit in the second case would
      // deadlock against the subject.
      async function runWithAppendAfterFirstRead(
        subject: (
          withAppendAfterRead: (
            tx: Prisma.TransactionClient
          ) => Prisma.TransactionClient
        ) => Promise<void>
      ): Promise<{ blockedOnLock: boolean }> {
        let appendDone: Promise<void> | undefined
        let appendSettled = false
        let blockedOnLock = false
        let appendStarted = false

        const startAppend = async (): Promise<void> => {
          if (appendStarted) return
          appendStarted = true
          await db.videoVariant.update({
            where: { id: variantId(SPANISH) },
            data: { published: true }
          })
          appendDone = addLanguageToVideo(VIDEO_ID, SPANISH).finally(() => {
            appendSettled = true
          })
          const outcome = await Promise.race([
            appendDone.then(() => 'committed' as const),
            waitForAppendBlockedOnLock(() => appendSettled).then(
              () => 'blocked' as const
            )
          ])
          blockedOnLock = outcome === 'blocked'
        }

        await subject((tx) => runAfterVideoRead(tx, startAppend))
        if (appendDone == null)
          throw new Error('the subject never read a Video')
        await appendDone

        return { blockedOnLock }
      }

      // Resolves once the append is seen waiting on a lock. Stops polling, and
      // never resolves, once the append has settled: it committed first.
      async function waitForAppendBlockedOnLock(
        appendSettled: () => boolean
      ): Promise<void> {
        while (!appendSettled()) {
          const waiting = await db.$queryRaw<Array<{ count: bigint }>>`
            SELECT count(*) FROM pg_stat_activity
            WHERE datname = current_database()
              AND wait_event_type = 'Lock'
              AND query LIKE '%array_append%'
          `
          if (waiting[0].count > 0n) return
          await new Promise((resolve) => setTimeout(resolve, 20))
        }
        await new Promise<never>(() => undefined)
      }

      async function availableLanguages(): Promise<string[]> {
        const video = await db.video.findUniqueOrThrow({
          where: { id: VIDEO_ID },
          select: { availableLanguages: true }
        })
        return [...video.availableLanguages].sort(
          (a, b) => Number(a) - Number(b)
        )
      }
    }
  )
})

function variantId(languageId: string): string {
  return `race-test-${languageId}`
}

function variant(
  languageId: string,
  published: boolean
): Prisma.VideoVariantCreateManyInput {
  return {
    id: variantId(languageId),
    videoId: VIDEO_ID,
    languageId,
    published,
    slug: `${VIDEO_ID}/${languageId}`
  }
}

// Wraps a transaction client so `onRead` runs after each video.findUnique
// resolves, i.e. between the subject's read and its write.
function runAfterVideoRead(
  tx: Prisma.TransactionClient,
  onRead: () => Promise<void>
): Prisma.TransactionClient {
  const video = new Proxy(tx.video, {
    get(target, property) {
      if (property !== 'findUnique') return Reflect.get(target, property)
      return async (args: Prisma.VideoFindUniqueArgs) => {
        const result = await target.findUnique(args)
        await onRead()
        return result
      }
    }
  })
  return new Proxy(tx, {
    get(target, property) {
      return property === 'video' ? video : Reflect.get(target, property)
    }
  })
}
