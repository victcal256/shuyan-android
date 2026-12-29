"""Build and verify the side-by-side study edition with the workspace Android SDK."""
import os
from pathlib import Path
import shutil
import subprocess
import sys
from uuid import uuid4

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
SDK = ROOT / 'sdk'
JDK = SDK / 'jdk17' / 'jdk-17.0.2'
TOOLS = SDK / 'build-tools' / 'android-14'
SIGNING = Path(os.environ.get('STUDY_SIGNING_KEYSTORE', HERE / 'signing' / 'kaoyan.keystore'))


def main():
    args = sys.argv[1:]
    demo = args == ['--demo']
    if not demo:
        if len(args) != 1 or any(arg.startswith('-') for arg in args):
            raise SystemExit('Usage: build_study.py QUESTION_DATABASE | --demo')
        database = Path(args[0]).resolve(strict=True)
    jar = next((SDK / 'platforms').glob('*/android.jar'))
    out = HERE / 'studio-out' / uuid4().hex[:10]
    assets, classes, dex = (out / name for name in ('assets', 'classes', 'dex'))
    if not SIGNING.is_file():
        raise FileNotFoundError('Stable signing key missing')
    if not os.environ.get('STUDY_KEYSTORE_PASSWORD') or not os.environ.get('STUDY_KEY_PASSWORD'):
        raise ValueError('Set STUDY_KEYSTORE_PASSWORD and STUDY_KEY_PASSWORD before signing')
    for folder in (assets, classes, dex):
        folder.mkdir(parents=True, exist_ok=True)
    env = dict(os.environ, JAVA_HOME=str(JDK))

    def run(prog, *args):
        subprocess.run([str(prog), *map(str, args)], env=env, cwd=ROOT, check=True)

    web = HERE / 'build_study_web.py'

    def build_web(output, *flags):
        if demo:
            run(sys.executable, web, output, '--demo', *flags)
        else:
            run(sys.executable, web, output, '--database', database, *flags)

    build_web(assets / 'index.html')
    shutil.copyfile(ROOT / 'app' / 'ai-vendor' / 'KaTeX-LICENSE', assets / 'KaTeX-LICENSE.txt')
    shutil.copyfile(ROOT / 'app' / 'pako.LICENSE', assets / 'pako-LICENSE.txt')
    for license_file in (ROOT / 'app' / 'qr-vendor').glob('*.LICENSE'):
        shutil.copyfile(license_file, assets / (license_file.name + '.txt'))
    aapt = TOOLS / 'aapt2.exe'
    unsigned, aligned, apk = (out / name for name in ('base-unsigned.apk', 'base-aligned.apk', 'kaoyan-math-study.apk'))
    compiled = out / 'res.zip'
    run(aapt, 'compile', '--dir', HERE / 'res', '-o', compiled)
    run(aapt, 'link', '-o', unsigned, '-I', jar, '--manifest', HERE / 'StudioManifest.xml', '-R', compiled, '-A', assets, '--auto-add-overlay')
    retired = {'QuestionBankImport.java', 'KnowledgeStore.java'}
    sources = sorted(p for p in (HERE / 'java').rglob('*.java') if p.name not in retired)
    run(JDK / 'bin' / 'javac.exe', '-encoding', 'UTF-8', '-source', '8', '-target', '8', '-Xlint:-options', '-bootclasspath', jar, '-classpath', jar, '-d', classes, *sources)
    run(JDK / 'bin' / 'java.exe', '-cp', TOOLS / 'lib' / 'd8.jar', 'com.android.tools.r8.D8', '--release', '--min-api', 21, '--lib', jar, '--output', dex, *sorted(classes.rglob('*.class')))
    run(sys.executable, HERE / 'add_dex.py', unsigned, dex / 'classes.dex')
    align = TOOLS / 'zipalign.exe'
    run(align, '-f', '-p', 4, unsigned, aligned)
    signer = TOOLS / 'lib' / 'apksigner.jar'
    run(JDK / 'bin' / 'java.exe', '-jar', signer, 'sign', '--ks', SIGNING,
        '--ks-pass', 'env:STUDY_KEYSTORE_PASSWORD', '--key-pass', 'env:STUDY_KEY_PASSWORD', '--out', apk, aligned)
    run(JDK / 'bin' / 'java.exe', '-jar', signer, 'verify', '--verbose', apk)
    run(align, '-c', '-p', 4, apk)
    build_web(apk, '--verify-apk')
    print(f'STUDIO_DIR={out}', flush=True)


if __name__ == '__main__':
    main()
