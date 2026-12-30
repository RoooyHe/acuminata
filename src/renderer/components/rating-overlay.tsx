import { useLayoutEffect, useState } from "react";
import { cn } from "cn";
import { api, fire } from "../api";
import * as S from "../styles";
import type { RatingOverlayState } from "../../shared/types";

export function RatingOverlay() {
  const [state, setState] = useState<RatingOverlayState | null>(null);

  useLayoutEffect(() => {
    api.onRatingOverlay(setState);
  }, []);

  if (!state) return null;
  return (
    <div
      id="browserRating"
      role="group"
      aria-label="视频评分"
      className="flex h-11 w-full items-center justify-center gap-0.5 rounded-lg border border-border bg-background"
    >
      {[1, 2, 3, 4, 5].map((rating) => (
        <button
          key={rating}
          type="button"
          data-rating={rating}
          aria-label={`${rating} 星`}
          aria-pressed={rating === state.rating}
          className={cn(S.star, rating <= state.rating && S.starOn)}
          onClick={() => fire(api.rateFromOverlay(state.tabId, state.recordId, rating))}
        >
          ★
        </button>
      ))}
    </div>
  );
}
