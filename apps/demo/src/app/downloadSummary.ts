import type { AccuracyReport } from "../accuracy/guidedTest";
import type { RecognitionReport } from "../accuracy/pairedAnalysis";

export function downloadSummary(report: AccuracyReport | RecognitionReport) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download =
    report.format === "signlab-paired-analysis/1"
      ? "signlab-analysis.json"
      : "signlab-accuracy.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
