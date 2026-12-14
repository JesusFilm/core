# api-media-core-edge (media edge worker)

The edge Worker in front of api-media's public media bucket: every public request for a media file passes through it. It serves Video Keys from the NZ Mirror with an R2 Fallback, and everything else from R2. Owns no entities; api-media writes the bucket. Routes, hosts and endpoints are in README.md.

## Language

**NZ Mirror**:
A one-way copy of the media bucket hosted in New Zealand and synced from R2 by Tatai. The Worker serves Video Keys from it. It picks up new and changed files but never deletions.
_Avoid_: CDN, origin (it is a copy, not the source of truth)

**Video Key**:
A bucket key eligible for the NZ Mirror: a video in one of the formats the Worker routes there (listed in README.md). Every other key comes from R2: videos in other formats, subtitles, audio previews, flags and backups.
_Avoid_: media file (subtitles are media too), video file (not every video file is a Video Key)

**R2 Fallback**:
Serving a Video Key from R2 because the NZ Mirror could not serve it: it failed, or it does not have the object yet.
_Avoid_: failover, retry

**Media Source**:
The store that answered a request: the NZ Mirror or R2. Every served response names it.

**Test Host**:
A second hostname on the same Worker, used to check it without going through the public route.
