# RetinaGrade model card — unevaluated workspace

No real trained checkpoint or authorized IDRiD images are currently installed. Actual accuracy, precision, recall, F1, kappa, calibration and uncertainty intervals are **unavailable**. Synthetic test metrics are software checks and must not be represented as model performance.

The intended research model is five-class EfficientNet-B0 with ImageNet initialization. The dataset pipeline targets authorized IDRiD disease-grading data and retains its official test split. Patient-level leakage cannot be ruled out without reliable group identifiers. Lesion annotations cover only a subset and are not assumed for grading images.

Training uses inverse-frequency class weighting calculated from training labels. Checkpoint selection uses validation macro F1. Optional temperature scaling uses validation only; calibration assessment on those same examples is optimistic. Frozen settings are required for held-out test evaluation.

This research prototype is not intended for diagnosis, triage, or clinical decisions. Performance on other populations, cameras, image quality, or clinical workflows is unknown. Encoding validation does not establish retinal content or clinical gradability. A completed evaluation writes a run-specific model card with actual counts, results and provenance.
