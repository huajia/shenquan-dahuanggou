"""Install public Node development tools with the committed npm lockfile."""
from pathlib import Path
import os
import shutil
import subprocess
ROOT = Path(__file__).resolve().parents[2]

def install():
    work = ROOT / 'work'
    temporary = work / '.tmp'
    temporary.mkdir(parents=True, exist_ok=True)
    env = {**os.environ, 'npm_config_cache': str(work / 'npm-cache'),
           'TEMP': str(temporary), 'TMP': str(temporary), 'TMPDIR': str(temporary)}
    # NPM_CLI can name npm-cli.js when npm is bundled rather than on PATH.
    command = [shutil.which('node') or 'node', os.environ['NPM_CLI']] if os.environ.get('NPM_CLI') else [shutil.which('npm') or 'npm']
    subprocess.run([*command, 'ci', '--ignore-scripts'], cwd=ROOT, env=env, check=True)

if __name__ == '__main__':
    install()
