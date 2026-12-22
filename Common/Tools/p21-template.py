"""Fetch only Godot's standard, single-thread web release template into a build cache."""
from pathlib import Path
import io
import hashlib
import sys
import subprocess
import zipfile
import re

url = 'https://github.com/godotengine/godot-builds/releases/download/4.6.1-stable/Godot_v4.6.1-stable_export_templates.tpz'
target = Path('test-results/p27/godot/web_nothreads_release.zip')


class Templates(io.RawIOBase):
    pos = 0
    size = int(re.findall(r'(?im)^content-length:\s*(\d+)', subprocess.check_output(['curl', '-fsSLI', url]).decode())[-1])

    def seek(self, offset, whence=0):
        self.pos = [0, self.pos, self.size][whence] + offset
        return self.pos

    def tell(self):
        return self.pos

    def read(self, n=-1):
        end = self.size if n < 0 else min(self.size, self.pos+n)
        if end <= self.pos:
            return b''
        if end-self.pos > 30000000:
            raise ValueError("Unexpected range")
        data = subprocess.check_output(['curl', '-fsSL', '--retry', '2', '--max-time', '120', '--max-filesize', '30000000', '-r', f'{self.pos}-{end-1}', url])
        if len(data) != end-self.pos:
            raise ValueError("Server did not return requested byte range")
        self.pos = end
        return data


if __name__ == '__main__':
    with zipfile.ZipFile(Templates()) as tpz:
        name = next(n for n in tpz.namelist() if n.endswith('web_nothreads_release.zip'))
        data = tpz.read(name)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
        with zipfile.ZipFile(target) as template:
            print([(f.filename, f.file_size) for f in template.infolist()])
    for doc in ['LICENSE', 'COPYRIGHT']:
        source = f'https://raw.githubusercontent.com/godotengine/godot/4.6.1-stable/{doc}.txt'
        subprocess.run(['curl', '-fsSL', '--retry', '2', source, '-o', target.parent / f'Godot-{doc}.txt'], check=True)
    if '--win64' in sys.argv:
        release = url.rsplit('/', 1)[0]
        package = 'Godot_v4.6.1-stable_win64.exe.zip'
        binary = subprocess.check_output(['curl', '-fsSL', '--retry', '2', f'{release}/{package}'])
        expected = subprocess.check_output(['curl', '-fsSL', f'{release}/SHA512-SUMS.txt']).decode().splitlines()
        if not any(row.split() == [hashlib.sha512(binary).hexdigest(), package] for row in expected):
            raise ValueError('Godot release checksum mismatch')
        with zipfile.ZipFile(io.BytesIO(binary)) as archive:
            for name in ['Godot_v4.6.1-stable_win64_console.exe', 'Godot_v4.6.1-stable_win64.exe']:
                archive.extract(name, target.parent)
