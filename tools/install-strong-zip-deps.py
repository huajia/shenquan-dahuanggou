"""Install build-only Zopfli for the current Python/platform, outside runtime."""
from pathlib import Path
import os
import subprocess
import sys
root = Path(__file__).resolve().parents[1]
work = root / 'work'
temporary = work / '.tmp'
temporary.mkdir(parents=True, exist_ok=True)
env = {**os.environ, 'PIP_CACHE_DIR': str(work / 'pip-cache'),
       'TEMP': str(temporary), 'TMP': str(temporary), 'TMPDIR': str(temporary)}
subprocess.run([sys.executable, '-m', 'pip', 'install', '--disable-pip-version-check',
                '--only-binary=:all:', '--no-deps', '--upgrade',
                '--target', str(work / 'strong-zip-deps'), 'zopfli==0.4.3'],
               env=env, check=True)
