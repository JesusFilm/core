/**
 * Field options for the linked account details of an Integration, on the
 * Integration itself or copied onto a GoogleSheetsSync. Either can be reached
 * through a parent with looser access, so the details carry their own check
 * instead of relying on the parent query: null unless the caller is signed in
 * and in the team.
 */
export const INTEGRATION_DETAILS_ACCESS = {
  authScopes: (parent: { teamId: string }) => ({
    isInTeam: parent.teamId
  }),
  unauthorizedResolver: () => null
}
