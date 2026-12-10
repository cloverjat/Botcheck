import type { Platform } from "@/lib/config";
import { createInstagramAdapter } from "./instagram";
import { createTikTokAdapter } from "./tiktok";
import { createXAdapter } from "./x";
import { createYouTubeAdapter } from "./youtube";
import { PlatformError, type PlatformAdapter } from "./types";

export * from "./types";
export { parseLink, LinkError } from "./detect";

/**
 * One adapter per platform. Swap a provider by replacing the entry here;
 * scoring only ever sees the PostStats shape.
 */
const adapters: Partial<Record<Platform, PlatformAdapter>> = {
  youtube: createYouTubeAdapter(),
  tiktok: createTikTokAdapter(),
  instagram: createInstagramAdapter(),
  x: createXAdapter(),
};

export function getAdapter(platform: Platform): PlatformAdapter {
  const a = adapters[platform];
  if (!a) throw new PlatformError("unsupported", `${platform} not supported yet`);
  if (!a.isConfigured()) throw new PlatformError("not_configured", `${platform} adapter missing credentials`);
  return a;
}
