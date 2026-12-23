/**
 * Field options for the linked account details of an Integration. An
 * Integration can be reached through any parent that exposes its team, public
 * ones included, so the details carry their own check instead of relying on
 * the parent query: null unless the caller is signed in and in the team.
 */
export const INTEGRATION_DETAILS_ACCESS = {
  authScopes: (integration: { teamId: string }) => ({
    isInTeam: integration.teamId
  }),
  unauthorizedResolver: () => null
}
