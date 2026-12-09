// forge image commit: a read-only query, which the laptop's `forge install` runs over SSH: the
// commit agent-base was built from, nothing when there is no image. forge image build's switch
// (image-build.ts) hands it `commit`.
import type { Context } from "../../../../shared/src/system/context.ts";
import { latestImageCommit } from "../../services/incus/containers.ts";

export async function imageCommit(ctx: Context): Promise<number> {
  const commit = await latestImageCommit(ctx);
  if (commit) ctx.out(commit);
  return 0;
}
