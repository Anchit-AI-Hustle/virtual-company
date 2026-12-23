#!/usr/bin/env bash
# Prints small copies of the test pictures into the job log as base64, one line each: "PICTURE name data".
# Agent sessions can read job logs but cannot download GitHub's artifacts. pictures.sh <folder>
set -uo pipefail
python3 -m venv "$RUNNER_TEMP/pictures" && "$RUNNER_TEMP/pictures/bin/pip" install -q pillow
"$RUNNER_TEMP/pictures/bin/python" - "$1" <<'PY'
import base64, io, pathlib, sys
from PIL import Image
root = pathlib.Path(sys.argv[1])
for f in sorted(root.rglob("*.png")):
    small, out = Image.open(f).convert("RGB"), io.BytesIO()
    small.thumbnail((900, 900))
    small.save(out, "JPEG", quality=60)
    print("PICTURE", str(f.relative_to(root)).replace("/", "_").replace(" ", "_"), base64.b64encode(out.getvalue()).decode())
PY
