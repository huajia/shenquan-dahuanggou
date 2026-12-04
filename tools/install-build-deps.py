"""Compatibility entry point. Public tools use the cross-platform npm lockfile."""
from pathlib import Path
import importlib.util
root = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('qa_install', root / 'tools/qa/install-deps.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
if __name__ == '__main__':
    module.install()
