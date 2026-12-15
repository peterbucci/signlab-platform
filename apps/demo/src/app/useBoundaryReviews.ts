import { useCallback, useMemo, useState } from "react";

import { saveReview, type ReviewEntry, type ScoredReview } from "../accuracy/boundaryReview";
import { ReviewInference } from "../accuracy/reviewInference";

// One owner across manual pauses and the final summary. Only indexes and model
// responses live here. DiagnosticCapture owns the original observations.
export function useBoundaryReviews() {
  const inference = useMemo(() => new ReviewInference(), []);
  const [blinded, setBlinded] = useState(false);
  const [entries, setEntries] = useState<ReadonlyMap<number, ReviewEntry>>(() => new Map());

  const clear = useCallback(() => {
    inference.dispose();
    setBlinded(false);
    setEntries(new Map());
  }, [inference]);

  function update(number: number, review?: ScoredReview) {
    setEntries((current) => {
      const entry = review ? saveReview(current.get(number), review) : {};
      return new Map(current).set(number, entry);
    });
  }

  return {
    inference,
    entries,
    blinded,
    setBlinded,
    hidden: (number: number) => blinded && !entries.has(number),
    update,
    clear,
  };
}

export type BoundaryReviews = ReturnType<typeof useBoundaryReviews>;
