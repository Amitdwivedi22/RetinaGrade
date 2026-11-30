import argparse
import sys


def _main(name: str) -> None:
    parser = argparse.ArgumentParser(prog=f"retinagrade-{name}", description=f"RetinaGrade {name} workspace entry point")
    parser.parse_args()
    print(f"{name} is not implemented in this phase.", file=sys.stderr)
    raise SystemExit(2)


def validate() -> None:
    from .dataset import prepare
    parser = argparse.ArgumentParser(prog="retinagrade-validate", description="Validate and prepare local IDRiD grading data")
    for name in ("train-images", "train-labels", "test-images", "test-labels", "output"):
        parser.add_argument("--" + name, required=True)
    parser.add_argument("--groups", help="CSV with source_split,image_id,group_id")
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--validation-fraction", type=float, default=0.2)
    args = parser.parse_args()
    try:
        ok = prepare(args.train_images, args.train_labels, args.test_images, args.test_labels, args.output, args.groups, args.seed, args.validation_fraction)
    except (OSError, ValueError) as exc:
        print(f"Dataset preparation failed: {type(exc).__name__}", file=sys.stderr)
        raise SystemExit(2) from None
    print("Dataset validation passed." if ok else "Dataset validation failed; inspect the report.")
    if not ok: raise SystemExit(1)


def train() -> None:
    from .training import main
    main()


def evaluate() -> None:
    from .evaluation import main
    main()
