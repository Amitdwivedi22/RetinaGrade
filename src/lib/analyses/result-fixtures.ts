import { DEMO_ANALYSES } from "@/lib/analyses/fixtures";
import { demoProbabilities } from "@/lib/analyses/results";
import type { DemoResultFixture } from "@/lib/analyses/types";

// One historical record deliberately has no detailed output to demonstrate the
// unavailable layout. No retinal or explanation assets are bundled or invented.
export const DEMO_RESULTS: Readonly<Record<string, DemoResultFixture>> = Object.freeze(Object.fromEntries(
  DEMO_ANALYSES.flatMap((record) => record.status === "completed" && record.id !== "DEMO-AN-018" ? [[record.id, Object.freeze({
    probabilities: demoProbabilities(record.grade), originalImage: null, explanation: null, fixtureVersion: "demo-result-v1",
  })]] : []),
));
