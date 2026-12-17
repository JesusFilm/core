export function wasPublishSkipped(
  before: { edgePublishedAt?: string | null },
  after: { edgePublishedAt?: string | null } | undefined
): boolean {
  return after?.edgePublishedAt === before.edgePublishedAt
}
