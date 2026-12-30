import { MetadataWorker } from "./worker.ts";
import { TagCleaner } from "./tags/worker.ts";
export function createMetadataController(store, providers) {
  const metadata = new MetadataWorker(store, providers);
  const tags = new TagCleaner(store);
  return {
    schedule() {
      metadata.schedule();
      tags.schedule();
    },
    stop() {
      tags.stop();
      metadata.stop();
    },
    control(action: string, fingerprint?: string) {
      return action.startsWith("tags")
        ? tags.control(action)
        : metadata.control(action, fingerprint);
    },
  };
}
