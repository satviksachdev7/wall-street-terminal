import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
from build_static_export import build  # noqa: E402


class StaticExport(unittest.TestCase):
    def test_committed_export_is_up_to_date(self):
        for name, text in build().items():
            self.assertTrue((ROOT / "static-export" / name).read_text(encoding="utf-8") == text,
                            f"static-export/{name} is stale: run python3 scripts/build_static_export.py")


if __name__ == "__main__":
    unittest.main()
