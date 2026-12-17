interface PublishTimestamp {
  edgePublishedAt?: unknown
}

export function wasPublishSkipped(
  before: PublishTimestamp,
  after: PublishTimestamp | undefined
): boolean {
  return after?.edgePublishedAt === before.edgePublishedAt
}
