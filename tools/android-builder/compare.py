"""Read-only source comparison. Reports paths only. No environment or runtime data."""
import hashlib, pathlib, sys
if len(sys.argv) != 2:
    raise SystemExit("usage: python3 compare.py /absolute/path/to/deployed/source")
base = pathlib.Path(sys.argv[1]).resolve(strict=True)
baseline = pathlib.Path(__file__).with_name("baseline.sha256")
def files(root):
    for top in ("server/src","web/src","web/public"):
        for path in (root/top).rglob("*"):
            if path.is_file() and not path.is_symlink():
                yield path.relative_to(root).as_posix()
expected = {}
for line in baseline.read_text().splitlines():
    digest, name = line.split("  ",1)
    expected[name] = digest
differences = 0
for name in sorted(set(expected).union(files(base))):
    path = base/name
    if path.is_symlink() or base not in path.resolve().parents or not path.is_file():
        status = "missing or not regular"
    elif name not in expected:
        status = "extra"
    elif hashlib.sha256(path.read_bytes()).hexdigest() != expected[name]:
        status = "different"
    else:
        continue
    differences += 1
    print(status, repr(name))
print("Source path differences",differences)
