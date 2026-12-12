# CI runners

`JesusFilm/core` jobs that build, test or deploy request `jfp-proxmox-core`. Jobs that only compute or collect something run on GitHub-hosted `ubuntu-latest` instead: Danger, the Prisma migration and GraphQL schema checks, each workflow's `affected` job, and the small jobs that only report a status. Hosted runners are free for this public repository and never queue behind the shared pool, so a job that needs no build-sized CPU or memory belongs there. Hosted jobs restore the pnpm cache (`cache: pnpm`). Self-hosted jobs differ: Main's `build` and `test` install without it (`package-manager-cache: false`), because restoring that cache into a disposable guest was slower than installing, while the other self-hosted jobs that install dependencies still restore it.

The JesusFilm organization has two shared scale sets: `jfp-shared-jfp00` and `jfp-shared-jfp01`. They also advertise `jfp-proxmox-private`, so JesusFilm jobs draw from the same capacity on each host. There is no per-author or per-event runner selection.

JFP00 has five shared slots and JFP01 has ten. Each shared job runs in a disposable Ubuntu guest with 8 vCPUs, 24 GiB RAM and a 120 GiB disk. GitHub assigns jobs to the host sets; a job already running on a failed host needs a retry. Guests can reach the public internet but cannot reach the hosts, private networks or peer guests.

If a job waits, check the requested label in GitHub Actions and the `ci-scaleset-canary.service` readiness on both hosts (`http://127.0.0.1:9189/readyz`). Inspect service journals and available host memory/storage before changing the pool. The [runner operating guide](https://github.com/JesusFilm/tandem-network/blob/main/infrastructure/ci-scaleset-canary/README.md) contains the host inventory and recovery procedure.
