import sys, zipfile, shutil

apk, dex = sys.argv[1], sys.argv[2]
tmp = apk + '.tmp'
shutil.copyfile(apk, tmp)
with zipfile.ZipFile(tmp, 'a', zipfile.ZIP_DEFLATED) as z:
    names = z.namelist()
    if 'classes.dex' in names:
        z.remove('classes.dex') if hasattr(z, 'remove') else None
    z.write(dex, 'classes.dex')
shutil.move(tmp, apk)
with zipfile.ZipFile(apk) as z:
    n = z.namelist()
print('entries:', len(n), '| has dex:', 'classes.dex' in n, '| assets:', sum(x.startswith('assets/') for x in n))
