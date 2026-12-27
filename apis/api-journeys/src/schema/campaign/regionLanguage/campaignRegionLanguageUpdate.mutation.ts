import { Prisma } from '@core/prisma/journeys/client'

import { GATEWAY_TIMEOUT_MS } from '../../../lib/gateway/graphqlRequest'
import { builder } from '../../builder'
import { snapshotOf } from '../block/journey/snapshot'
import { CampaignRegionLanguageRef } from '../campaignRegionLanguage'
import { campaignWrite } from '../campaignWrite'
import { conflict } from '../errors'
import { JourneyWithPublicUrl } from '../getJourneyPublicUrl'
import { parseJourneyLink, resolveShareLanguageJourney } from '../journeyLink'
import {
  NULL_FIELD_ERROR,
  TEXT_CAPS,
  assertLengthOrNull,
  assertNotNull
} from '../validation'

import { CampaignRegionLanguageUpdateInput } from './inputs'
import {
  authorizeRegionLanguageUpdate,
  createRegionLanguageQrCode,
  retargetRegionLanguageQrCode
} from './service'

builder.mutationField('campaignRegionLanguageUpdate', (t) =>
  t.withAuth({ isAuthenticated: true }).prismaField({
    description:
      'Link, swap, unlink or re-describe the journey a Share Language hands out. A pasted `url` (admin link or public URL on any domain) resolves to a live-published journey of any team with the routing filter skipped, and its title and description are snapshotted; `journeyId` links by id or, as `null`, unlinks. The Campaign QR Code follows in the same step: linking creates a `QrCode` row in the campaign’s team with its short link (drafts too, never lazily), swapping retargets the same short link so printed codes stay valid, unlinking keeps the row and its short link, which a later link retargets. Re-linking the journey already linked keeps the snapshot and only creates a missing Campaign QR Code. The journey’s visitors feed the public Campaign Stats, so linking it (by `url` or `journeyId`, an undo included) needs the right to see its stats: journey Update, as the Plausible stats queries check — a member or manager of its team, or its owner or editor. Linking creates no journey access row; unlinking needs no journey rights. `title` and `description` edit the snapshot and mark it edited (`snapshotEdited`, which an undo can set back outright); linking another journey or unlinking clears the mark.\n\nAuth: campaign Update — any member or manager of the campaign’s team — plus journey Update on a journey being linked.\n\nErrors:\n- NOT_FOUND: id does not resolve.\n- FORBIDDEN: caller is not in the team.\n- FORBIDDEN (field: `url` / `journeyId`): "You can only link a journey whose stats you can see".\n- BAD_USER_INPUT (field: `url` / `journeyId`): not a journey link, or "Journey not found or not published".\n- BAD_USER_INPUT (field: `title` / `description`): over the length cap.\n- CONFLICT (field: `url`): the URL resolved to a different Journey than expectedUrlJourneyId; refresh the preview and retry.\n' +
      NULL_FIELD_ERROR,
    type: CampaignRegionLanguageRef,
    nullable: false,
    args: {
      id: t.arg({ type: 'ID', required: true }),
      expectedUrlJourneyId: t.arg.id({
        required: false,
        description:
          'The Journey previewed for input.url. After the existing URL and access checks, a different resolved Journey returns CONFLICT without linking or returning its fields. Refresh the preview before retrying. Ignored when input.url is omitted.'
      }),
      expectedJourneyId: t.arg.id({
        required: false,
        description:
          'The Journey the caller expects to be linked before this edit. Checked under the Share Language write lock. A changed or removed link returns CONFLICT; refresh the Share Language before retrying.'
      }),
      input: t.arg({ type: CampaignRegionLanguageUpdateInput, required: true })
    },
    resolve: async (
      query,
      _parent,
      { id: rawId, input, expectedJourneyId, expectedUrlJourneyId },
      context
    ) => {
      const id = String(rawId)
      const regionLanguage = await authorizeRegionLanguageUpdate(
        id,
        context.user
      )
      const campaign = regionLanguage.region.campaign
      const url = assertNotNull(input.url, 'url')
      const snapshotEdited = assertNotNull(
        input.snapshotEdited,
        'snapshotEdited'
      )
      const data: Prisma.CampaignRegionLanguageUncheckedUpdateInput = {}

      if (input.title !== undefined)
        data.title = assertLengthOrNull(
          input.title,
          'title',
          TEXT_CAPS.journeyTitle
        )
      if (input.description !== undefined)
        data.description = assertLengthOrNull(
          input.description,
          'description',
          TEXT_CAPS.journeyDescription
        )
      if (input.title !== undefined || input.description !== undefined)
        data.snapshotEdited = true
      if (snapshotEdited !== undefined) data.snapshotEdited = snapshotEdited

      let journey: JourneyWithPublicUrl | null | undefined
      if (url !== undefined) {
        journey = await resolveShareLanguageJourney(
          parseJourneyLink(url),
          'url',
          context.user
        )
        if (expectedUrlJourneyId != null && journey.id !== expectedUrlJourneyId)
          throw conflict(
            'This journey link changed; refresh and try again',
            'url'
          )
      } else if (input.journeyId !== undefined)
        journey =
          input.journeyId == null
            ? null
            : await resolveShareLanguageJourney(
                { id: String(input.journeyId) },
                'journeyId',
                context.user
              )

      // Decide from the row as locked, not as authorised: a concurrent call
      // may already have linked or unlinked it, and a second "Use this
      // journey" waits and re-reads `qrCodeId` instead of minting a second QR
      // row and short link. The short-link step is decided inside the write
      // and applied as its last statement; should the commit fail after
      // that, it is undone.
      return await campaignWrite(
        campaign.id,
        { shareLanguage: id },
        async ({ tx, externalStep }) => {
          const current = await tx.campaignRegionLanguage.findUniqueOrThrow({
            where: { id },
            include: { qrCode: true }
          })
          if (
            expectedJourneyId != null &&
            current.journeyId !== expectedJourneyId
          )
            throw conflict(
              'another journey was just linked; refresh and try again',
              'journeyId'
            )

          if (journey === null && current.journeyId != null) {
            // Unlink: the QR row and its short link stay, still pointing at
            // the last linked journey, so printed codes keep working; a
            // later link retargets them.
            data.journeyId = null
            data.title = null
            data.description = null
            data.snapshotEdited = false
          } else if (journey != null) {
            // Re-linking the journey already linked keeps its snapshot, an
            // edited one included; it only mints a missing QR code.
            if (journey.id !== current.journeyId) {
              data.journeyId = journey.id
              const snapshot = snapshotOf(journey)
              data.title = snapshot.title
              data.description = snapshot.description
              data.snapshotEdited = false
            }
            if (current.qrCode == null) {
              const created = await createRegionLanguageQrCode(
                tx,
                campaign.teamId,
                journey.id
              )
              data.qrCodeId = created.qrCodeId
              externalStep(created.step)
            } else if (current.qrCode.toJourneyId !== journey.id)
              externalStep(
                await retargetRegionLanguageQrCode(
                  tx,
                  current.qrCode,
                  journey.id
                )
              )
          }

          return await tx.campaignRegionLanguage.update({
            ...query,
            where: { id },
            data
          })
        },
        // The short-link step is a gateway call of up to
        // GATEWAY_TIMEOUT_MS inside this transaction: outlast it.
        { timeout: GATEWAY_TIMEOUT_MS + 5_000 }
      )
    }
  })
)
