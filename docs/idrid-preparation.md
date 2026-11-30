# IDRiD disease-grading preparation

Obtain the disease-grading dataset from the [IDRiD authors' IEEE DataPort record](https://ieee-dataport.org/open-access/indian-diabetic-retinopathy-image-dataset-idrid), after reviewing the source's current access, license, attribution and permitted-use terms. The [dataset paper](https://www.mdpi.com/2306-5729/3/3/25) describes 413 official training and 103 official test images with separate DR/DME grading CSVs. Lesion annotations are available only for a subset and are not required here. Do not upload or commit private images, labels or generated manifests.

Automated access to the official download pages was denied and actual label files were not available in this workspace. The parser supports normalized `Image name`/`Image No` and `Retinopathy grade`/`DR Grade` headers; inspect the supplied official CSVs and verify these names before use. Unrecognized or ambiguous columns fail validation rather than guessing. DME labels are not used.

After authorized acquisition, arrange the original files locally, for example:

```text
ml/data/idrid/train-images/   # official training images
ml/data/idrid/test-images/    # official test images
ml/data/idrid/train-labels.csv
ml/data/idrid/test-labels.csv
```

Run from the repository root, with a **new**, unused output directory:

```bash
uv sync --project ml --locked
uv run --project ml retinagrade-validate \
  --train-images ml/data/idrid/train-images --train-labels ml/data/idrid/train-labels.csv \
  --test-images ml/data/idrid/test-images --test-labels ml/data/idrid/test-labels.csv \
  --output ml/data/prepared-v1 --seed 42 --validation-fraction 0.2
```

Add `--groups ml/data/idrid/groups.csv` only when a trustworthy authorized patient mapping exists. Its columns are `source_split,image_id,group_id`, with `source_split` equal to `train` or `test`; cover every image exactly once. IDs are scoped by official split. The tool does not infer patients from deidentified filenames. Without a mapping, patient-level leakage cannot be ruled out. Group splits search a fixed set of seeded candidates for class coverage and approximate proportions; they can fail if the data cannot support a valid split.

The tool writes `validation-report.txt` and `validation-report.json` even on validation failure; `manifest.json` appears only on success. Duplicate bytes, conflicting labels, missing/corrupt images, extra images, ambiguous IDs and cross-split groups require correction before rerunning with a fresh output directory. Records carry checksums, source split, derived split, relative filename and optional group ID; resolve filenames relative to the corresponding configured image directory. Generated reports and manifests may contain sensitive dataset identifiers; store them privately.

The official test assignment is never changed. Validation and test data are not augmented or resampled. Do not use test results to select models or training settings. This software prepares data only; it does not establish clinical validity.

Verification: 14 ML tests passed on Python 3.10 with synthetic fixtures only; dependency compatibility checks passed. The suite covers deterministic splits, official test preservation, missing and corrupt files, invalid labels, duplicate and conflicting images, group overlap, incomplete group mapping, impossible stratification, and overwrite prevention. Actual IDRiD labels and images were not available and have not been validated in this workspace. The test runner reported the existing Starlette/AnyIO deprecation warning.
